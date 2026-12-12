import React, { useEffect, useState, useCallback } from "react";
import {
  ShoppingBag,
  Plus,
  Search,
  MessageSquare,
  Trash2,
  CheckCircle2,
  Inbox,
} from "lucide-react";
import { api, API_BASE_URL } from "@/services/api";
import { notifyDataChanged, subscribeData } from "@/services/academicApi";

export interface MarketplaceListing {
  id: string;
  institutionId: string;
  sellerUserId: string;
  sellerName: string;
  listingType: "FOR_SALE" | "FOR_RENT" | "WANTED";
  title: string;
  description: string;
  priceCents: number;
  category: string;
  condition: string;
  status: "ACTIVE" | "RESERVED" | "CLOSED";
  hasImage: boolean;
  createdAt: string;
}

interface StudentMarketplaceProps {
  currentUserId: string;
}

export function StudentMarketplace({ currentUserId }: StudentMarketplaceProps) {
  const [listings, setListings] = useState<MarketplaceListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<"ALL" | "FOR_SALE" | "FOR_RENT" | "WANTED">("ALL");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [showForm, setShowForm] = useState(false);

  const [listingType, setListingType] = useState<"FOR_SALE" | "FOR_RENT" | "WANTED">("FOR_SALE");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priceInput, setPriceInput] = useState("");
  const [category, setCategory] = useState("hardware");
  const [condition, setCondition] = useState("good");
  const [imageBase64, setImageBase64] = useState<string | undefined>(undefined);
  const [imageFilename, setImageFilename] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);

  const [inquireId, setInquireId] = useState<string | null>(null);
  const [inquiryMessage, setInquiryMessage] = useState("");
  const [inquiryContact, setInquiryContact] = useState("");
  const [inquirySent, setInquirySent] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [openInquiriesId, setOpenInquiriesId] = useState<string | null>(null);
  const [inquiriesByListing, setInquiriesByListing] = useState<
    Record<
      string,
      Array<{
        id: string;
        buyerName: string;
        message: string;
        contactInfo: string;
        createdAt: string;
      }>
    >
  >({});

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const fetchListings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, string> = {};
      if (filterType !== "ALL") params.type = filterType;
      if (debouncedSearch.trim()) params.search = debouncedSearch.trim();
      const res = await api.get<MarketplaceListing[]>("/api/student/marketplace", { params });
      if (!res.success) {
        throw new Error(res.error || "Failed to load marketplace");
      }
      setListings(res.data || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load marketplace");
    } finally {
      setLoading(false);
    }
  }, [filterType, debouncedSearch]);

  useEffect(() => {
    void fetchListings();
  }, [fetchListings]);

  useEffect(() => {
    return subscribeData(() => {
      void fetchListings();
    });
  }, [fetchListings]);

  const toggleSellerInquiries = async (listingId: string) => {
    if (openInquiriesId === listingId) {
      setOpenInquiriesId(null);
      return;
    }
    setOpenInquiriesId(listingId);
    const res = await api.get<
      Array<{
        id: string;
        buyerName: string;
        message: string;
        contactInfo: string;
        createdAt: string;
      }>
    >(`/api/student/marketplace/${listingId}/inquiries`);
    if (res.success && res.data) {
      setInquiriesByListing((prev) => ({ ...prev, [listingId]: res.data! }));
    }
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setImageBase64(undefined);
      setImageFilename(undefined);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("Product image must be 5 MB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImageBase64(reader.result);
        setImageFilename(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const priceCents = Math.max(0, Math.round((parseFloat(priceInput) || 0) * 100));
      const res = await api.post<MarketplaceListing>("/api/student/marketplace", {
        listingType,
        title,
        description,
        priceCents,
        category,
        condition,
        ...(imageBase64 ? { imageBase64, imageFilename } : {}),
      });
      if (!res.success) {
        throw new Error(res.error || "Failed to create listing");
      }
      setTitle("");
      setDescription("");
      setPriceInput("");
      setImageBase64(undefined);
      setImageFilename(undefined);
      setShowForm(false);
      notifyDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create listing");
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (id: string, status: "ACTIVE" | "RESERVED" | "CLOSED") => {
    setError(null);
    const res = await api.patch(`/api/student/marketplace/${id}`, { status });
    if (!res.success) {
      setError(res.error || "Failed to update listing status.");
      return;
    }
    notifyDataChanged();
  };

  const handleDelete = async (id: string) => {
    setError(null);
    const res = await api.delete(`/api/student/marketplace/${id}`);
    if (!res.success) {
      setError(res.error || "Failed to delete listing.");
      return;
    }
    setConfirmDeleteId(null);
    notifyDataChanged();
  };

  const handleInquire = async (e: React.FormEvent, id: string) => {
    e.preventDefault();
    setError(null);
    const res = await api.post(`/api/student/marketplace/${id}/inquire`, {
      message: inquiryMessage,
      contactInfo: inquiryContact,
    });
    if (!res.success) {
      setError(res.error || "Failed to send inquiry.");
      return;
    }
    setInquireId(null);
    setInquiryMessage("");
    setInquiryContact("");
    setInquirySent(id);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2">
            <ShoppingBag className="h-5 w-5" />
            Student Project Marketplace
          </h2>
          <p className="text-sm text-muted-foreground">
            Student-only board to buy, sell, or request project kits, sensors, hardware, and study
            materials.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          <Plus className="h-4 w-4" />
          {showForm ? "Cancel" : "Post Listing"}
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleCreate} className="rounded-lg border bg-card p-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="mkt-listing-type" className="block text-xs font-medium mb-1">
                Type
              </label>
              <select
                id="mkt-listing-type"
                value={listingType}
                onChange={(e) =>
                  setListingType(e.target.value as "FOR_SALE" | "FOR_RENT" | "WANTED")
                }
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value="FOR_SALE">For Sale (Buy)</option>
                <option value="FOR_RENT">For Rent</option>
                <option value="WANTED">Wanted / Looking For</option>
              </select>
            </div>
            <div>
              <label htmlFor="mkt-listing-category" className="block text-xs font-medium mb-1">
                Category
              </label>
              <select
                id="mkt-listing-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value="hardware">Hardware & IoT Kits</option>
                <option value="sensors">Sensors & Microcontrollers</option>
                <option value="software">Project Templates & Notes</option>
                <option value="lab">Lab Equipment</option>
                <option value="textbooks">Textbooks & Reference</option>
                <option value="general">Other Project Gear</option>
              </select>
            </div>
            <div>
              <label htmlFor="mkt-listing-price" className="block text-xs font-medium mb-1">
                Price (INR)
              </label>
              <input
                id="mkt-listing-price"
                type="number"
                min="0"
                step="0.01"
                value={priceInput}
                onChange={(e) => setPriceInput(e.target.value)}
                placeholder="0.00"
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                required
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="mkt-listing-title" className="block text-xs font-medium mb-1">
                Title
              </label>
              <input
                id="mkt-listing-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Engineering Mathematics Textbook"
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                required
                minLength={3}
              />
            </div>
            <div>
              <label htmlFor="mkt-listing-condition" className="block text-xs font-medium mb-1">
                Condition
              </label>
              <select
                id="mkt-listing-condition"
                value={condition}
                onChange={(e) => setCondition(e.target.value)}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value="new">New</option>
                <option value="like-new">Like New</option>
                <option value="good">Good</option>
                <option value="fair">Fair</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="mkt-listing-description" className="block text-xs font-medium mb-1">
              Description
            </label>
            <textarea
              id="mkt-listing-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="Describe the item, edition, pickup location, or what you are looking for..."
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              required
              minLength={5}
            />
          </div>
          <div>
            <label htmlFor="mkt-listing-photo" className="block text-xs font-medium mb-1">
              Product Photo (Optional, PNG/JPEG, max 5 MB)
            </label>
            <input
              id="mkt-listing-photo"
              type="file"
              accept="image/png,image/jpeg"
              onChange={handleImageChange}
              className="w-full text-xs file:mr-3 file:rounded file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-xs file:font-medium"
            />
            {imageBase64 && (
              <img
                src={imageBase64}
                alt="Listing preview"
                className="mt-2 h-28 w-28 rounded-md border object-cover"
              />
            )}
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
          >
            {submitting ? "Posting..." : "Publish Listing"}
          </button>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-md border p-1">
          {(["ALL", "FOR_SALE", "FOR_RENT", "WANTED"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setFilterType(t)}
              className={`rounded px-3 py-1 text-xs font-medium ${
                filterType === t ? "bg-primary text-primary-foreground" : "text-muted-foreground"
              }`}
            >
              {t === "ALL"
                ? "All"
                : t === "FOR_SALE"
                  ? "For Sale"
                  : t === "FOR_RENT"
                    ? "For Rent"
                    : "Wanted"}
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void fetchListings();
            }}
            aria-label="Search marketplace listings"
            placeholder="Search listings..."
            className="w-full rounded-md border bg-background pl-9 pr-3 py-1.5 text-sm"
          />
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading marketplace listings...</p>
      ) : listings.length === 0 ? (
        <p className="text-sm text-muted-foreground">No active listings found.</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {listings.map((item) => {
            const isOwner = item.sellerUserId === currentUserId;
            return (
              <div key={item.id} className="rounded-lg border bg-card p-4 space-y-3">
                {item.hasImage && (
                  <img
                    src={`${API_BASE_URL}/api/student/marketplace/${item.id}/image`}
                    alt={item.title}
                    className="h-44 w-full rounded-md border object-cover"
                  />
                )}
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="inline-block rounded bg-secondary px-2 py-0.5 text-xs font-medium mr-2">
                      {item.listingType === "FOR_SALE"
                        ? "For Sale"
                        : item.listingType === "FOR_RENT"
                          ? "For Rent"
                          : "Wanted"}
                    </span>
                    <span className="text-xs text-muted-foreground capitalize">
                      {item.category}
                    </span>
                    <h3 className="font-semibold mt-1">{item.title}</h3>
                  </div>
                  <span className="font-semibold text-sm">
                    ₹{(item.priceCents / 100).toFixed(2)}
                    {item.listingType === "FOR_RENT" ? "/day" : ""}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground">{item.description}</p>
                <div className="flex items-center justify-between text-xs text-muted-foreground pt-2 border-t">
                  <span>
                    Posted by {item.sellerName} · {item.condition} · {item.status}
                  </span>
                  <div className="flex items-center gap-2">
                    {isOwner ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void toggleSellerInquiries(item.id)}
                          className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
                        >
                          <Inbox className="h-3.5 w-3.5" />
                          Inquiries
                        </button>
                        {item.status === "ACTIVE" && (
                          <button
                            type="button"
                            onClick={() => void handleStatusChange(item.id, "RESERVED")}
                            className="inline-flex items-center gap-1 text-primary hover:underline"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Mark Reserved
                          </button>
                        )}
                        {confirmDeleteId === item.id ? (
                          <span className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleDelete(item.id)}
                              className="inline-flex items-center gap-1 font-semibold text-destructive hover:underline"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-muted-foreground hover:underline"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            className="inline-flex items-center gap-1 text-destructive hover:underline"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setInquireId(inquireId === item.id ? null : item.id)}
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        Express Interest
                      </button>
                    )}
                  </div>
                </div>
                {inquirySent === item.id && (
                  <p className="text-xs text-emerald-600">Interest sent to {item.sellerName}.</p>
                )}
                {isOwner && openInquiriesId === item.id && (
                  <div className="space-y-2 pt-2 border-t text-xs">
                    <p className="font-semibold">Buyer Inquiries</p>
                    {(inquiriesByListing[item.id] || []).length === 0 ? (
                      <p className="text-muted-foreground">No inquiries yet.</p>
                    ) : (
                      (inquiriesByListing[item.id] || []).map((inq) => (
                        <div key={inq.id} className="rounded border bg-muted/40 p-2 space-y-0.5">
                          <p className="font-medium">
                            {inq.buyerName} ·{" "}
                            <span className="text-primary">{inq.contactInfo}</span>
                          </p>
                          <p className="text-muted-foreground">{inq.message}</p>
                        </div>
                      ))
                    )}
                  </div>
                )}
                {inquireId === item.id && (
                  <form
                    onSubmit={(e) => void handleInquire(e, item.id)}
                    className="space-y-2 pt-2 border-t"
                  >
                    <input
                      type="text"
                      value={inquiryContact}
                      onChange={(e) => setInquiryContact(e.target.value)}
                      placeholder="Your contact (email / phone / room)"
                      className="w-full rounded border bg-background px-2.5 py-1.5 text-xs"
                      required
                    />
                    <input
                      type="text"
                      value={inquiryMessage}
                      onChange={(e) => setInquiryMessage(e.target.value)}
                      placeholder="Message to seller..."
                      className="w-full rounded border bg-background px-2.5 py-1.5 text-xs"
                      required
                    />
                    <button
                      type="submit"
                      className="rounded bg-primary px-3 py-1 text-xs font-medium text-primary-foreground"
                    >
                      Send Inquiry
                    </button>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

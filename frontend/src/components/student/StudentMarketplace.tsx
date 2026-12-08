import React, { useEffect, useState } from "react";
import { ShoppingBag, Plus, Search, MessageSquare, Trash2, CheckCircle2 } from "lucide-react";

export interface MarketplaceListing {
  id: string;
  institutionId: string;
  sellerUserId: string;
  sellerName: string;
  listingType: "FOR_SALE" | "WANTED";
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
  apiBaseUrl: string;
}

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(/(?:^|;\s*)handover_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1] || "") : "";
}

export function StudentMarketplace({ currentUserId, apiBaseUrl }: StudentMarketplaceProps) {
  const [listings, setListings] = useState<MarketplaceListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<"ALL" | "FOR_SALE" | "WANTED">("ALL");
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);

  const [listingType, setListingType] = useState<"FOR_SALE" | "WANTED">("FOR_SALE");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priceInput, setPriceInput] = useState("");
  const [category, setCategory] = useState("textbooks");
  const [condition, setCondition] = useState("good");
  const [submitting, setSubmitting] = useState(false);

  const [inquireId, setInquireId] = useState<string | null>(null);
  const [inquiryMessage, setInquiryMessage] = useState("");
  const [inquiryContact, setInquiryContact] = useState("");
  const [inquirySent, setInquirySent] = useState<string | null>(null);

  const fetchListings = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (filterType !== "ALL") params.set("type", filterType);
      if (search.trim()) params.set("search", search.trim());
      const res = await fetch(`${apiBaseUrl}/api/student/marketplace?${params.toString()}`, {
        credentials: "include",
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to load marketplace");
      }
      setListings(json.data || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load marketplace");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchListings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterType]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const priceCents = Math.max(0, Math.round((parseFloat(priceInput) || 0) * 100));
      const res = await fetch(`${apiBaseUrl}/api/student/marketplace`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": getCsrfToken(),
        },
        body: JSON.stringify({
          listingType,
          title,
          description,
          priceCents,
          category,
          condition,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to create listing");
      }
      setTitle("");
      setDescription("");
      setPriceInput("");
      setShowForm(false);
      await fetchListings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create listing");
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (id: string, status: "ACTIVE" | "RESERVED" | "CLOSED") => {
    try {
      const res = await fetch(`${apiBaseUrl}/api/student/marketplace/${id}`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": getCsrfToken(),
        },
        body: JSON.stringify({ status }),
      });
      if (res.ok) await fetchListings();
    } catch {
      // Ignore transient errors
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await fetch(`${apiBaseUrl}/api/student/marketplace/${id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { "X-CSRF-Token": getCsrfToken() },
      });
      if (res.ok) await fetchListings();
    } catch {
      // Ignore transient errors
    }
  };

  const handleInquire = async (e: React.FormEvent, id: string) => {
    e.preventDefault();
    try {
      const res = await fetch(`${apiBaseUrl}/api/student/marketplace/${id}/inquire`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": getCsrfToken(),
        },
        body: JSON.stringify({
          message: inquiryMessage,
          contactInfo: inquiryContact,
        }),
      });
      if (res.ok) {
        setInquireId(null);
        setInquiryMessage("");
        setInquiryContact("");
        setInquirySent(id);
      }
    } catch {
      // Ignore transient errors
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2">
            <ShoppingBag className="h-5 w-5" />
            Student Marketplace
          </h2>
          <p className="text-sm text-muted-foreground">
            Buy, sell, or request textbooks, electronics, and campus essentials with peers.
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
              <label className="block text-xs font-medium mb-1">Type</label>
              <select
                value={listingType}
                onChange={(e) => setListingType(e.target.value as "FOR_SALE" | "WANTED")}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value="FOR_SALE">For Sale</option>
                <option value="WANTED">Wanted / Looking For</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value="textbooks">Textbooks & Notes</option>
                <option value="electronics">Electronics</option>
                <option value="dorm">Dorm & Essentials</option>
                <option value="general">General</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Price (INR)</label>
              <input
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
              <label className="block text-xs font-medium mb-1">Title</label>
              <input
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
              <label className="block text-xs font-medium mb-1">Condition</label>
              <select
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
            <label className="block text-xs font-medium mb-1">Description</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="Describe the item, edition, pickup location, or what you are looking for..."
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              required
              minLength={5}
            />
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
          {(["ALL", "FOR_SALE", "WANTED"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setFilterType(t)}
              className={`rounded px-3 py-1 text-xs font-medium ${
                filterType === t ? "bg-primary text-primary-foreground" : "text-muted-foreground"
              }`}
            >
              {t === "ALL" ? "All" : t === "FOR_SALE" ? "For Sale" : "Wanted"}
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
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="inline-block rounded bg-secondary px-2 py-0.5 text-xs font-medium mr-2">
                      {item.listingType === "FOR_SALE" ? "For Sale" : "Wanted"}
                    </span>
                    <span className="text-xs text-muted-foreground capitalize">
                      {item.category}
                    </span>
                    <h3 className="font-semibold mt-1">{item.title}</h3>
                  </div>
                  <span className="font-semibold text-sm">
                    ₹{(item.priceCents / 100).toFixed(2)}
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
                        <button
                          type="button"
                          onClick={() => void handleDelete(item.id)}
                          className="inline-flex items-center gap-1 text-destructive hover:underline"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </button>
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

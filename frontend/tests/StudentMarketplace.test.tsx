import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { StudentMarketplace } from "@/features/marketplace/StudentMarketplace";
import { api } from "@/services/api";

vi.mock("@/services/api", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
  getApiBaseUrl: () => "",
}));

vi.mock("@/services/academicApi", () => ({
  notifyDataChanged: vi.fn(),
  subscribeData: vi.fn(() => () => {}),
}));

describe("StudentMarketplace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requires explicit two-step confirmation before deleting an owned listing", async () => {
    vi.mocked(api.get).mockResolvedValue({
      success: true,
      data: [
        {
          id: "mkt-1",
          sellerUserId: "usr-stu-1",
          sellerName: "Alex Wright",
          listingType: "FOR_SALE",
          title: "Raspberry Pi 5 Kit",
          description: "Includes power supply and case",
          priceCents: 6500,
          category: "hardware",
          condition: "like_new",
          status: "ACTIVE",
          hasImage: false,
          createdAt: "2026-02-01T00:00:00Z",
        },
      ],
    });
    vi.mocked(api.delete).mockResolvedValue({ success: true });

    render(<StudentMarketplace currentUserId="usr-stu-1" />);

    await waitFor(() => {
      expect(screen.getByText("Raspberry Pi 5 Kit")).toBeInTheDocument();
    });

    // Step 1: clicking Delete asks for confirmation and does NOT delete yet
    fireEvent.click(screen.getByText("Delete"));
    expect(api.delete).not.toHaveBeenCalled();
    expect(screen.getByText("Confirm Delete")).toBeInTheDocument();

    // Cancel returns cleanly without deleting
    fireEvent.click(screen.getByText("Cancel"));
    expect(api.delete).not.toHaveBeenCalled();

    // Step 2: Confirm Delete triggers DELETE /api/student/marketplace/mkt-1
    fireEvent.click(screen.getByText("Delete"));
    fireEvent.click(screen.getByText("Confirm Delete"));

    await waitFor(() => {
      expect(api.delete).toHaveBeenCalledWith("/api/student/marketplace/mkt-1");
    });
  });
});

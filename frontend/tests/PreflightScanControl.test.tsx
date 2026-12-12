import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PreflightScanControl } from "@/components/common/PreflightScanControl";

describe("PreflightScanControl", () => {
  it("rejects unsupported file extensions and oversized files before invoking onFileSelect", () => {
    const onFileSelect = vi.fn();
    const onFileRemove = vi.fn();

    render(
      <PreflightScanControl
        selectedFile={null}
        onFileSelect={onFileSelect}
        onFileRemove={onFileRemove}
        maxSizeBytes={1024}
      />,
    );

    const input = screen.getByTestId("preflight-file-input") as HTMLInputElement;

    // 1. Disallowed extension (.exe)
    const badExt = new File(["MZ"], "malware.exe", { type: "application/octet-stream" });
    fireEvent.change(input, { target: { files: [badExt] } });
    expect(onFileSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/Unsupported file format/i);

    // 2. Oversized PDF (> 1024 bytes)
    const bigPdf = new File([new Uint8Array(2048)], "huge.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [bigPdf] } });
    expect(onFileSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/exceeds maximum allowed size/i);

    // 3. Valid PDF within limit
    const okPdf = new File(["%PDF-1.4\nhello"], "clean.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [okPdf] } });
    expect(onFileSelect).toHaveBeenCalledTimes(1);
    expect(onFileSelect).toHaveBeenCalledWith(okPdf);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

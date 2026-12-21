import React, { useState, useRef } from "react";
import { Upload, FileText, X, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface PreflightScanControlProps {
  selectedFile: File | null;
  onFileSelect: (file: File) => void;
  onFileRemove: () => void;
  allowedFormats?: string[];
  maxSizeBytes?: number;
  compact?: boolean;
}

export function PreflightScanControl({
  selectedFile,
  onFileSelect,
  onFileRemove,
  allowedFormats = ["pdf", "docx", "doc", "txt", "png", "jpg", "jpeg"],
  maxSizeBytes = 25 * 1024 * 1024,
  compact = false,
}: PreflightScanControlProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (file: File) => {
    const ext = file.name.includes(".") ? file.name.split(".").pop()?.toLowerCase() || "" : "";
    const normalizedAllowed = allowedFormats.map((f) => f.replace(/^\./, "").toLowerCase());
    if (!ext || !normalizedAllowed.includes(ext)) {
      setValidationError(
        `Unsupported file format ".${ext || "unknown"}". Allowed: ${normalizedAllowed.map((f) => f.toUpperCase()).join(", ")}.`,
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (file.size <= 0) {
      setValidationError("Selected file is empty.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (file.size > maxSizeBytes) {
      setValidationError(
        `File exceeds maximum allowed size of ${(maxSizeBytes / (1024 * 1024)).toFixed(0)} MB.`,
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setValidationError(null);
    onFileSelect(file);
  };

  const handleFileRemove = () => {
    setValidationError(null);
    onFileRemove();
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileChange(e.dataTransfer.files[0]);
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        data-testid="preflight-file-input"
        className="hidden"
        accept={allowedFormats.map((f) => `.${f}`).join(",")}
        onChange={(e) => {
          if (e.target.files && e.target.files[0]) {
            handleFileChange(e.target.files[0]);
          }
        }}
      />

      {validationError && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 rounded-lg p-2.5 text-xs text-rose-700 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      {/* Main Drag-and-Drop or Select Zone */}
      {!compact && (
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition-all ${
            isDragging
              ? "border-[#29B6F6] bg-[#D9F2FF]/60 scale-[0.99]"
              : "border-slate-200 bg-[#F0F6FC]/70 hover:bg-[#F0F6FC] hover:border-[#4FC3F7]"
          }`}
        >
          <div className="w-11 h-11 rounded-xl bg-[#E1F0FF] border border-[#4FC3F7]/40 shadow-xs flex items-center justify-center mx-auto mb-2 text-[#1E88E5]">
            <Upload className="w-5 h-5 text-[#1E88E5]" />
          </div>

          <div className="text-sm font-semibold text-[#1A2B4C]">
            {selectedFile ? selectedFile.name : "Click to browse or drag and drop your file here"}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Supports {allowedFormats.map((f) => f.toUpperCase()).join(", ")} (Max{" "}
            {(maxSizeBytes / (1024 * 1024)).toFixed(0)} MB)
          </p>
        </div>
      )}

      {/* Upload Action Button */}
      <div className="flex flex-wrap items-center gap-2.5">
        <Button
          type="button"
          variant="outline"
          onClick={() => fileInputRef.current?.click()}
          className="text-xs font-medium h-9 px-4 border-slate-300 text-slate-700 hover:bg-slate-100 gap-1.5 shadow-xs"
        >
          <Upload className="w-3.5 h-3.5 text-slate-500" />
          <span>{selectedFile ? "Change File" : "Upload File"}</span>
        </Button>
      </div>

      {/* Selected File Card */}
      {selectedFile && (
        <div className="bg-[#F0F6FC] border border-slate-200/90 rounded-xl p-3.5 flex items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#E1F0FF] border border-[#4FC3F7]/40 flex items-center justify-center text-[#1E88E5] shrink-0 shadow-2xs">
              <FileText className="w-4.5 h-4.5 text-[#1E88E5]" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#1A2B4C] truncate">
                {selectedFile.name}
              </div>
              <div className="text-[11px] text-slate-500 font-mono flex items-center gap-2">
                <span>{(selectedFile.size / 1024).toFixed(1)} KB</span>
                <span>·</span>
                <span className="uppercase">{selectedFile.name.split(".").pop() || "FILE"}</span>
                <span>·</span>
                <span>{selectedFile.type || "binary"}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleFileRemove}
            className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer"
            title="Remove file"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}

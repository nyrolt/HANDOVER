import React, { useState, useRef } from "react";
import {
  Upload,
  FileText,
  Search,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  Sparkles,
  X,
  FileCheck2,
  ShieldCheck,
  ArrowRight,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { submissionsApi, PreflightScanResult } from "@/services/submissionsApi";

export interface PreflightScanControlProps {
  selectedFile: File | null;
  fileBase64: string;
  onFileSelect: (file: File) => void;
  onFileRemove: () => void;
  assignmentId?: string;
  assignmentTitle?: string;
  assignmentDeadline?: string;
  projectId?: string;
  sectionId?: string;
  studentId?: string;
  studentName?: string;
  studentEmail?: string;
  userId?: string;
  allowedFormats?: string[];
  maxSizeBytes?: number;
  onScanResultChange?: (result: PreflightScanResult | null) => void;
  onOpenConverter?: () => void;
  compact?: boolean;
}

export function PreflightScanControl({
  selectedFile,
  fileBase64,
  onFileSelect,
  onFileRemove,
  assignmentId,
  assignmentTitle,
  assignmentDeadline,
  projectId,
  sectionId,
  studentId,
  studentName,
  studentEmail,
  userId,
  allowedFormats = ["pdf", "docx", "doc", "txt", "png", "jpg", "jpeg"],
  maxSizeBytes = 25 * 1024 * 1024,
  onScanResultChange,
  onOpenConverter,
  compact = false,
}: PreflightScanControlProps) {
  const [isScanning, setIsScanning] = useState(false);
  const [scanResult, setScanResult] = useState<PreflightScanResult | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (file: File) => {
    // Invalidate prior scan result whenever a new file is chosen
    setScanResult(null);
    setScanError(null);
    if (onScanResultChange) onScanResultChange(null);
    onFileSelect(file);
  };

  const handleFileRemove = () => {
    setScanResult(null);
    setScanError(null);
    if (onScanResultChange) onScanResultChange(null);
    onFileRemove();
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleScan = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!selectedFile || !fileBase64) return;

    setIsScanning(true);
    setScanError(null);

    try {
      const res = await submissionsApi.preflightScan({
        filename: selectedFile.name,
        fileBase64,
        assignmentId,
        assignmentTitle,
        assignmentDeadline,
        projectId,
        sectionId,
        studentId,
        studentName,
        studentEmail,
        userId,
      });

      if (res.success && res.data?.scanResult) {
        setScanResult(res.data.scanResult);
        if (onScanResultChange) onScanResultChange(res.data.scanResult);
      } else {
        const err = res.error || "Preflight scanning failed. Please try again.";
        setScanError(err);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Network error during scan.";
      setScanError(msg);
    } finally {
      setIsScanning(false);
    }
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
        className="hidden"
        accept={allowedFormats.map((f) => `.${f}`).join(",")}
        onChange={(e) => {
          if (e.target.files && e.target.files[0]) {
            handleFileChange(e.target.files[0]);
          }
        }}
      />

      {/* Main Drag-and-Drop or Select Zone */}
      {!compact && (
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition-all ${
            isDragging
              ? "border-blue-500 bg-blue-50/50 scale-[0.99]"
              : "border-slate-200 bg-slate-50/60 hover:bg-slate-50 hover:border-slate-300"
          }`}
        >
          <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 shadow-xs flex items-center justify-center mx-auto mb-2 text-slate-700">
            <Upload className="w-5 h-5 text-blue-600" />
          </div>

          <div className="text-sm font-semibold text-slate-800">
            {selectedFile ? selectedFile.name : "Click to browse or drag and drop your file here"}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Supports {allowedFormats.map((f) => f.toUpperCase()).join(", ")} (Max{" "}
            {(maxSizeBytes / (1024 * 1024)).toFixed(0)} MB)
          </p>
        </div>
      )}

      {/* Side-by-Side Action Bar: [ Upload File ] [ Scan File ] */}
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

        <Button
          type="button"
          onClick={handleScan}
          disabled={!selectedFile || isScanning}
          className={`text-xs font-medium h-9 px-4 gap-1.5 transition-all shadow-xs ${
            !selectedFile
              ? "bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed"
              : isScanning
                ? "bg-blue-600 text-white cursor-wait opacity-90"
                : "bg-blue-600 hover:bg-blue-700 text-white active:scale-98"
          }`}
        >
          {isScanning ? (
            <>
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>Scanning Document...</span>
            </>
          ) : (
            <>
              <Search className="w-3.5 h-3.5" />
              <span>Scan File</span>
            </>
          )}
        </Button>

        {selectedFile && !scanResult && !isScanning && (
          <span className="text-[11px] text-blue-600 font-medium flex items-center gap-1 animate-pulse">
            <Sparkles className="w-3 h-3" />
            Click &quot;Scan File&quot; to test integrity &amp; format before submitting
          </span>
        )}
      </div>

      {/* Selected File Card */}
      {selectedFile && (
        <div className="bg-slate-50 border border-slate-200/90 rounded-xl p-3.5 flex items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-700 shrink-0 shadow-2xs">
              <FileText className="w-4.5 h-4.5 text-blue-600" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-800 truncate">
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

      {/* Scanning Progress Alert */}
      {isScanning && (
        <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 text-xs text-blue-900 flex items-center gap-2.5 animate-in fade-in duration-200">
          <Clock className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
          <div className="flex-1">
            <span className="font-semibold">Executing Pre-Submission Document Scan:</span> Checking
            magic bytes, file integrity, format support, readability, and assignment requirements...
          </div>
        </div>
      )}

      {/* Scan Error Message */}
      {scanError && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <div className="font-semibold">Preflight Scan Notice</div>
            <div>{scanError}</div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleScan}
            className="text-[11px] h-7 px-2 border-rose-300 text-rose-800 hover:bg-rose-100"
          >
            Retry Scan
          </Button>
        </div>
      )}

      {/* Compact Scan Result Card */}
      {scanResult && (
        <div
          className={`rounded-2xl border p-4.5 space-y-3.5 shadow-xs transition-all animate-in fade-in-50 duration-200 ${
            scanResult.readyToSubmit
              ? "bg-white border-emerald-200/90"
              : scanResult.status === "Unsupported Format"
                ? "bg-violet-50/40 border-violet-200"
                : "bg-amber-50/40 border-amber-200"
          }`}
        >
          {/* Header Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2 min-w-0">
              <FileCheck2
                className={`w-4 h-4 shrink-0 ${
                  scanResult.readyToSubmit ? "text-emerald-600" : "text-amber-600"
                }`}
              />
              <span className="text-xs font-semibold text-slate-900 truncate">
                Pre-Scan Analysis: {scanResult.filename}
              </span>
            </div>

            {/* Status Badge */}
            <span
              className={`font-mono text-[11px] font-semibold px-2.5 py-0.5 rounded-full border flex items-center gap-1.5 self-start shrink-0 ${
                scanResult.status === "Scan Passed"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : scanResult.status === "Unsupported Format"
                    ? "bg-violet-50 text-violet-700 border-violet-200"
                    : scanResult.status === "Corrupted File"
                      ? "bg-rose-50 text-rose-700 border-rose-200"
                      : "bg-amber-50 text-amber-700 border-amber-200"
              }`}
            >
              {scanResult.status === "Scan Passed" ? (
                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
              ) : scanResult.status === "Corrupted File" ? (
                <XCircle className="w-3 h-3 text-rose-600" />
              ) : (
                <AlertTriangle className="w-3 h-3 text-amber-600" />
              )}
              {scanResult.status}
            </span>
          </div>

          {/* Checklist Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            {/* 1. File Integrity */}
            <div className="p-2.5 rounded-lg bg-slate-50/80 border border-slate-100 flex items-start gap-2">
              {scanResult.checks.integrity.passed ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <span className="font-medium text-slate-800">
                  {scanResult.checks.integrity.label}
                </span>
                <p className="text-[11px] text-slate-500 font-mono mt-0.5 leading-snug">
                  {scanResult.checks.integrity.message}
                </p>
              </div>
            </div>

            {/* 2. File Format */}
            <div className="p-2.5 rounded-lg bg-slate-50/80 border border-slate-100 flex items-start gap-2">
              {scanResult.checks.format.passed ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <span className="font-medium text-slate-800">{scanResult.checks.format.label}</span>
                <p className="text-[11px] text-slate-500 font-mono mt-0.5 leading-snug">
                  {scanResult.checks.format.message}
                </p>
              </div>
            </div>

            {/* 3. File Size */}
            <div className="p-2.5 rounded-lg bg-slate-50/80 border border-slate-100 flex items-start gap-2">
              {scanResult.checks.size.passed ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <span className="font-medium text-slate-800">{scanResult.checks.size.label}</span>
                <p className="text-[11px] text-slate-500 font-mono mt-0.5 leading-snug">
                  {scanResult.checks.size.message}
                </p>
              </div>
            </div>

            {/* 4. Document Readability */}
            <div className="p-2.5 rounded-lg bg-slate-50/80 border border-slate-100 flex items-start gap-2">
              {scanResult.checks.readability.passed ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <span className="font-medium text-slate-800">
                  {scanResult.checks.readability.label}
                </span>
                <p className="text-[11px] text-slate-500 font-mono mt-0.5 leading-snug">
                  {scanResult.checks.readability.message}
                </p>
              </div>
            </div>
          </div>

          {/* Status Summary & Actions */}
          <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              {scanResult.readyToSubmit ? (
                <div className="inline-flex items-center gap-1.5 text-emerald-800 font-medium">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <span>
                    Status: <strong className="text-emerald-900">Ready to Submit</strong>. All
                    preliminary checks satisfied.
                  </span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 text-amber-800 font-medium">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    Status:{" "}
                    <strong className="text-amber-900">
                      {scanResult.recommendations[0] || "Review issues before submission."}
                    </strong>
                  </span>
                </div>
              )}
            </div>

            {/* Quick conversion CTA if convertible or unsupported */}
            {(!scanResult.readyToSubmit || scanResult.canConvert) && onOpenConverter && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onOpenConverter}
                className="text-xs h-7.5 px-3 border-indigo-200 text-indigo-700 hover:bg-indigo-50 gap-1 self-start sm:self-auto shrink-0"
              >
                <Sparkles className="w-3 h-3 text-indigo-500" />
                <span>Open File Converter</span>
                <ArrowRight className="w-3 h-3 ml-0.5" />
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

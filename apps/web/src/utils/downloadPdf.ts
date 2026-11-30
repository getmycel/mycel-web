/** Save engine-generated PDF bytes through a temporary object URL. */
export function downloadPdf(bytes: Uint8Array, filename: string): void {
  const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  // Revoke after the click has started the download; immediately can cancel it.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

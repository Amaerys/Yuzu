// PDF pages. Filled in the next step (pdf.js is loaded here, and only here).
import type { BookInfo } from "./books";
export default function PdfView({ book, onClose }: { book: BookInfo; blob: Blob; onClose: () => void }) {
  return <div className="rd-wait"><p>PDF reading is being built: “{book.title}”.</p><button className="btn" onClick={onClose}>Back</button></div>;
}

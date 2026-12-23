/** Saves text files from the browser: no server, no network. */
export interface DownloadFile {
  name: string;
  content: string;
  type: string;
}

/** One download for each file. The content already starts with its byte order mark, which a Blob keeps. */
export function downloadFiles(files: readonly DownloadFile[]): void {
  for (const f of files) {
    const url = URL.createObjectURL(new Blob([f.content], { type: f.type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = f.name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Left alive long enough for the browser to start the download.
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}

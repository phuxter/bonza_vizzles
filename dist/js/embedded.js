// Built-in puzzles, stored as layout JSON files in dist/embedded/.
export const EMBEDDED = [
  { id: 'island', label: 'Island' },
  { id: 'space', label: 'Space' },
  { id: 'medieval', label: 'Medieval' },
];

export const embeddedUrl = (id) => `embedded/${id}.json`;

export async function fetchEmbedded(id) {
  const response = await fetch(embeddedUrl(id), { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

// True when the page is served by serve.py, which can write the files back.
export async function canSaveEmbedded() {
  try {
    const response = await fetch('api/status', { cache: 'no-store' });
    return response.ok && (await response.json()).embeddedWritable === true;
  } catch {
    return false;
  }
}

export async function saveEmbedded(id, layout) {
  const response = await fetch(`api/embedded/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(layout, null, 2) + '\n',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
}

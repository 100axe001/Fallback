const BACKEND_URL = '/api';

export type AISource = 'groq' | 'offline';

export interface NovaStatus {
  online: boolean;
  model: string;
  source: AISource;
}

export async function getNovaStatus(): Promise<NovaStatus> {
  try {
    const res = await fetch('/health', { signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const data = await res.json();
      return { online: true, model: data.model || 'llama-3.3-70b-versatile', source: 'groq' };
    }
    return { online: false, model: 'none', source: 'offline' };
  } catch {
    return { online: false, model: 'none', source: 'offline' };
  }
}

export function getSourceLabel(source: AISource): string {
  return source === 'groq' ? '[CORE: GROQ ⚡]' : '[CORE: OFFLINE ❌]';
}

export { BACKEND_URL };

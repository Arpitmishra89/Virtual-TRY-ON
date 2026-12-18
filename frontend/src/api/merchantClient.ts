import type { GarmentTemplateId, MerchantGarment } from '../types/ar';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

async function parseErrorDetail(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: string };
    if (typeof body.detail === 'string' && body.detail.trim().length > 0) {
      return body.detail;
    }
  } catch {
    // Ignore non-JSON error payloads
  }
  return `Request failed with HTTP ${res.status}`;
}

export async function listMerchantGarments(): Promise<{
  online: boolean;
  garments: MerchantGarment[];
}> {
  try {
    const res = await fetch(apiUrl('/api/garments'));
    if (!res.ok) {
      return { online: false, garments: [] };
    }
    const data = (await res.json()) as MerchantGarment[];
    return {
      online: true,
      garments: Array.isArray(data) ? data : [],
    };
  } catch {
    return { online: false, garments: [] };
  }
}

export interface UploadMerchantGarmentInput {
  name: string;
  templateId: GarmentTemplateId;
  frontImage: File;
  backImage?: File | null;
}

export async function uploadMerchantGarment(
  input: UploadMerchantGarmentInput,
): Promise<MerchantGarment> {
  const form = new FormData();
  form.append('name', input.name.trim());
  form.append('template_id', input.templateId);
  form.append('front_image', input.frontImage);
  if (input.backImage) {
    form.append('back_image', input.backImage);
  }

  const res = await fetch(apiUrl('/api/merchants/garments/upload'), {
    method: 'POST',
    body: form,
  });

  if (!res.ok) {
    throw new Error(await parseErrorDetail(res));
  }

  return (await res.json()) as MerchantGarment;
}

export async function deleteMerchantGarment(garmentId: string): Promise<void> {
  const res = await fetch(apiUrl(`/api/garments/${encodeURIComponent(garmentId)}`), {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(await parseErrorDetail(res));
  }
}


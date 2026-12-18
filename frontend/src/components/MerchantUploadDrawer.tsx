import { useEffect, useState } from 'react';
import { ImagePlus, Loader2, Sparkles, Upload, X } from 'lucide-react';
import { uploadMerchantGarment } from '../api/merchantClient';
import { GARMENT_TEMPLATE_LIST } from '../geometry/garmentTemplates';
import type { GarmentTemplateId, MerchantGarment } from '../types/ar';

interface MerchantUploadDrawerProps {
  open: boolean;
  defaultTemplateId: GarmentTemplateId;
  backendOnline: boolean;
  onClose: () => void;
  onUploaded: (garment: MerchantGarment) => void;
}

export function MerchantUploadDrawer({
  open,
  defaultTemplateId,
  backendOnline,
  onClose,
  onUploaded,
}: MerchantUploadDrawerProps) {
  const [name, setName] = useState('');
  const [templateId, setTemplateId] = useState<GarmentTemplateId>(defaultTemplateId);
  const [frontFile, setFrontFile] = useState<File | null>(null);
  const [backFile, setBackFile] = useState<File | null>(null);
  const [frontPreviewUrl, setFrontPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<MerchantGarment | null>(null);

  useEffect(() => {
    setTemplateId(defaultTemplateId);
  }, [defaultTemplateId]);

  useEffect(() => {
    if (!frontFile) {
      setFrontPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(frontFile);
    setFrontPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [frontFile]);

  if (!open) {
    return null;
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!frontFile) {
      setErrorMsg('Select a front flat-lay garment image first.');
      return;
    }
    const cleanName = name.trim() || frontFile.name.replace(/\.[^.]+$/, '');

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const created = await uploadMerchantGarment({
        name: cleanName,
        templateId,
        frontImage: frontFile,
        backImage: backFile,
      });
      setLastResult(created);
      onUploaded(created);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to upload garment texture.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="merchant-drawer" aria-label="Merchant flat-lay upload drawer">
      <div className="merchant-drawer-header">
        <div className="template-title">
          <Upload size={16} color="#38bdf8" aria-hidden="true" />
          <span>Merchant Photo-to-UV Pipeline</span>
          {!backendOnline ? (
            <span className="hud-chip hud-chip-warn">Backend offline (port 8000)</span>
          ) : null}
        </div>
        <button
          type="button"
          className="btn btn-sm btn-secondary"
          onClick={onClose}
          aria-label="Close merchant upload drawer"
        >
          <X size={14} aria-hidden="true" />
          Close
        </button>
      </div>

      <form className="merchant-form" onSubmit={(e) => void handleSubmit(e)}>
        <div className="merchant-fields-grid">
          <label className="merchant-field">
            <span>Garment Name</span>
            <input
              type="text"
              placeholder="e.g. Studio Crimson Tee"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
            />
          </label>

          <label className="merchant-field">
            <span>Target 3D Template</span>
            <select
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value as GarmentTemplateId)}
            >
              {GARMENT_TEMPLATE_LIST.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.label}
                </option>
              ))}
            </select>
          </label>

          <label className="merchant-field">
            <span>Front Flat-Lay Photo (PNG/JPEG/WebP, max 10 MB)</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => setFrontFile(e.target.files?.[0] ?? null)}
            />
          </label>

          <label className="merchant-field">
            <span>Optional Back Photo</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => setBackFile(e.target.files?.[0] ?? null)}
            />
          </label>
        </div>

        {errorMsg ? (
          <div className="merchant-error" role="alert">
            {errorMsg}
          </div>
        ) : null}

        <div className="merchant-preview-row">
          {frontPreviewUrl ? (
            <div className="uv-preview-box">
              <small>Source Flat-Lay</small>
              <img src={frontPreviewUrl} alt="Source flat-lay garment preview" />
            </div>
          ) : (
            <div className="uv-preview-empty">
              <ImagePlus size={18} aria-hidden="true" />
              <span>Pick a flat-lay shirt photo to project onto 3D UV space</span>
            </div>
          )}

          {lastResult ? (
            <div className="uv-preview-box">
              <small>
                Generated WebP UV ({lastResult.width}×{lastResult.height})
              </small>
              <img src={lastResult.texture_url} alt={`UV texture map for ${lastResult.name}`} />
            </div>
          ) : null}
        </div>

        <div className="merchant-actions">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting || !frontFile}
          >
            {submitting ? (
              <>
                <Loader2 size={15} className="spin-icon" aria-hidden="true" />
                Projecting UV Texture...
              </>
            ) : (
              <>
                <Sparkles size={15} aria-hidden="true" />
                Generate UV &amp; Wear in AR
              </>
            )}
          </button>
        </div>
      </form>
    </section>
  );
}


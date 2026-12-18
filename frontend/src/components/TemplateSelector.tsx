import { Shirt, Trash2, Upload } from 'lucide-react';
import { GARMENT_TEMPLATE_LIST } from '../geometry/garmentTemplates';
import type { FitSize, GarmentTemplateId, MerchantGarment } from '../types/ar';

const FIT_OPTIONS: ReadonlyArray<{ id: FitSize; label: string }> = [
  { id: 'slim', label: 'Slim' },
  { id: 'regular', label: 'Regular' },
  { id: 'relaxed', label: 'Relaxed' },
  { id: 'oversized', label: 'Oversized' },
];

interface TemplateSelectorProps {
  selectedTemplate: GarmentTemplateId;
  selectedMerchantId: string | null;
  merchantGarments: MerchantGarment[];
  backendOnline: boolean;
  uploadDrawerOpen: boolean;
  showGarment: boolean;
  fitSize: FitSize;
  onSelectTemplate: (templateId: GarmentTemplateId) => void;
  onSelectMerchantGarment: (garment: MerchantGarment) => void;
  onDeleteMerchantGarment: (garmentId: string) => void;
  onToggleUploadDrawer: () => void;
  onToggleGarment: () => void;
  onFitSizeChange: (fitSize: FitSize) => void;
}

export function TemplateSelector({
  selectedTemplate,
  selectedMerchantId,
  merchantGarments,
  backendOnline,
  uploadDrawerOpen,
  showGarment,
  fitSize,
  onSelectTemplate,
  onSelectMerchantGarment,
  onDeleteMerchantGarment,
  onToggleUploadDrawer,
  onToggleGarment,
  onFitSizeChange,
}: TemplateSelectorProps) {
  return (
    <section className="template-bar" aria-label="Garment template and merchant catalog selection">
      <div className="template-bar-header">
        <div className="template-title">
          <Shirt size={16} color="#38bdf8" aria-hidden="true" />
          <span>Garment Templates &amp; Catalog</span>
          <span className="hud-chip">
            {backendOnline ? `${merchantGarments.length} Merchant` : 'Local Fallback'}
          </span>
        </div>

        <div className="controls-group">
          <div className="fit-size-group" role="group" aria-label="Garment fit size">
            {FIT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`btn btn-sm ${fitSize === opt.id ? 'btn-active' : 'btn-secondary'}`}
                onClick={() => onFitSizeChange(opt.id)}
                aria-pressed={fitSize === opt.id}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`btn btn-sm ${uploadDrawerOpen ? 'btn-active' : 'btn-secondary'}`}
            onClick={onToggleUploadDrawer}
            aria-expanded={uploadDrawerOpen}
          >
            <Upload size={14} aria-hidden="true" />
            Merchant Upload
          </button>

          <button
            type="button"
            className={`btn btn-sm ${showGarment ? 'btn-active' : 'btn-secondary'}`}
            onClick={onToggleGarment}
            aria-pressed={showGarment}
          >
            Garment Overlay: {showGarment ? 'On' : 'Off'}
          </button>
        </div>
      </div>

      <div className="template-cards">
        {GARMENT_TEMPLATE_LIST.map((tpl) => {
          const isSelected = selectedMerchantId === null && tpl.id === selectedTemplate;
          return (
            <button
              key={tpl.id}
              type="button"
              className={`template-card ${isSelected ? 'selected' : ''}`}
              onClick={() => onSelectTemplate(tpl.id)}
              aria-pressed={isSelected}
            >
              <span
                className="template-swatch"
                style={{
                  background: `linear-gradient(135deg, ${tpl.baseColor} 65%, ${tpl.accentColor} 65%)`,
                }}
                aria-hidden="true"
              />
              <span className="template-card-text">
                <strong>{tpl.label}</strong>
                <small>{tpl.description}</small>
              </span>
            </button>
          );
        })}

        {merchantGarments.map((item) => {
          const isSelected = item.id === selectedMerchantId;
          return (
            <div key={item.id} className={`merchant-card ${isSelected ? 'selected' : ''}`}>
              <button
                type="button"
                className="merchant-card-select"
                onClick={() => onSelectMerchantGarment(item)}
                aria-pressed={isSelected}
              >
                <img
                  src={item.thumbnail_url}
                  alt={item.name}
                  className="merchant-thumb"
                />
                <span className="template-card-text">
                  <strong>{item.name}</strong>
                  <small>UV · {item.template_id}</small>
                </span>
              </button>
              <button
                type="button"
                className="merchant-delete-btn"
                title={`Delete ${item.name}`}
                aria-label={`Delete ${item.name}`}
                onClick={() => onDeleteMerchantGarment(item.id)}
              >
                <Trash2 size={13} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

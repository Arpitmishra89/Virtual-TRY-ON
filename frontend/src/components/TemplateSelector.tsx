import { Shirt } from 'lucide-react';
import { GARMENT_TEMPLATE_LIST } from '../geometry/garmentTemplates';
import type { GarmentTemplateId } from '../types/ar';

interface TemplateSelectorProps {
  selectedTemplate: GarmentTemplateId;
  showGarment: boolean;
  onSelectTemplate: (templateId: GarmentTemplateId) => void;
  onToggleGarment: () => void;
}

export function TemplateSelector({
  selectedTemplate,
  showGarment,
  onSelectTemplate,
  onToggleGarment,
}: TemplateSelectorProps) {
  return (
    <section className="template-bar" aria-label="Garment template selection">
      <div className="template-bar-header">
        <div className="template-title">
          <Shirt size={16} color="#38bdf8" aria-hidden="true" />
          <span>Procedural Garment Templates</span>
        </div>

        <button
          type="button"
          className={`btn btn-sm ${showGarment ? 'btn-active' : 'btn-secondary'}`}
          onClick={onToggleGarment}
          aria-pressed={showGarment}
        >
          Garment Overlay: {showGarment ? 'On' : 'Off'}
        </button>
      </div>

      <div className="template-cards">
        {GARMENT_TEMPLATE_LIST.map((tpl) => {
          const isSelected = tpl.id === selectedTemplate;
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
      </div>
    </section>
  );
}


import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';

const SECTIONS = [
  {
    title: 'Sales Forecast',
    items: [
      {
        label: 'Weekday & Trend Baseline',
        detail:
          'Learns each menu item and stocked product’s typical volume by day of the week across the last 8 weeks (including quiet zero-sale days), then adjusts for momentum over the past 4 weeks.',
      },
      {
        label: 'Multi-Year Seasonality & Events',
        detail:
          'Compares up to 3 prior years around the same calendar dates to capture campus holidays and seasonal shifts. Nightly AI notes explain drivers and may refine estimates (usually within 10%, or up to -20% to +25% for Special Dates).',
      },
      {
        label: 'Verified Accuracy',
        detail:
          'Backtests the model 4 weeks in the past against what actually sold. New products without enough sales history display "Not enough data" instead of guessing.',
      },
    ],
  },
  {
    title: 'Ingredient & Product Restock',
    items: [
      {
        label: 'Ingredients vs. Stocked Products',
        detail:
          'Raw material demand is derived from recipe usage across forecasted menu items; direct stocked products (pastries and bottled drinks) track finished-unit demand directly against on-hand stock.',
      },
      {
        label: 'Lead Time & Shelf-Life Caps',
        detail:
          'Reorder alerts account for each supplier’s delivery lead time plus a safety buffer. Perishable stocked products also cap suggested orders by shelf life and flag excess inventory at risk of spoiling.',
      },
      {
        label: 'Supplier-Split Purchase Orders',
        detail:
          'Batch orders group automatically by supplier into separate Purchase Orders so each vendor can confirm pricing, quantity, and delivery schedule independently.',
      },
    ],
  },
];

const BADGE_LEGEND = [
  {
    name: 'Order / Restock now',
    desc: 'Stock is out or below delivery lead-time coverage.',
  },
  {
    name: "Can't make",
    desc: 'Usable stock left is less than one serving of an active recipe.',
  },
  {
    name: 'Not used',
    desc: 'Ingredient is not assigned to any active recipe — avoid reordering.',
  },
  {
    name: 'Expiry Stages (FEFO)',
    desc: 'Use today (0-2d), Use first (3-6d), Watch (7-14d); expired batches are excluded from usable stock.',
  },
];

const ForecastGuideModal = ({ isOpen, onClose }) => {
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[99999] overflow-y-auto flex justify-center items-start pt-8 sm:pt-12 md:pt-14 pb-12 p-4 bg-black/60 backdrop-blur-xs animate-[modalBackdropFadeIn_0.2s_ease-out]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="forecast-guide-title"
        className="bg-white rounded-2xl shadow-2xl border border-zinc-200 w-full max-w-2xl max-h-[88vh] overflow-hidden flex flex-col animate-[modalPopIn_0.25s_cubic-bezier(0.16,1,0.3,1)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 bg-zinc-900 text-white flex items-center justify-between shrink-0">
          <div>
            <h3 id="forecast-guide-title" className="m-0 text-base font-bold">
              How Demand Forecasting Works
            </h3>
            <p className="m-0 text-xs text-zinc-400 mt-0.5">
              Plain-English guide to sales predictions, restock alerts, and inventory statuses
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-white p-1 cursor-pointer bg-transparent border-none inline-flex items-center justify-center"
            aria-label="Close"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 min-h-0 flex-1">
          {SECTIONS.map((sec) => (
            <section key={sec.title} className="space-y-2.5">
              <h4 className="m-0 text-xs font-bold uppercase tracking-wider text-zinc-500">
                {sec.title}
              </h4>
              <div className="grid grid-cols-1 gap-2.5">
                {sec.items.map((item) => (
                  <div
                    key={item.label}
                    className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200/80"
                  >
                    <div className="text-xs font-bold text-zinc-900">{item.label}</div>
                    <p className="m-0 mt-1 text-xs leading-relaxed text-zinc-600">{item.detail}</p>
                  </div>
                ))}
              </div>
            </section>
          ))}

          <section className="space-y-2.5">
            <h4 className="m-0 text-xs font-bold uppercase tracking-wider text-zinc-500">
              Status Indicators
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {BADGE_LEGEND.map((b) => (
                <div
                  key={b.name}
                  className="p-3 rounded-xl border border-zinc-200 bg-white"
                >
                  <div className="text-xs font-bold text-zinc-900">{b.name}</div>
                  <div className="mt-0.5 text-xs text-zinc-600 leading-snug">{b.desc}</div>
                </div>
              ))}
            </div>
          </section>
        </div>

        <div className="px-6 py-3.5 bg-zinc-50 border-t border-zinc-200 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-zinc-900 hover:bg-black text-white text-xs font-bold uppercase tracking-wider cursor-pointer transition-colors"
          >
            Got it
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default ForecastGuideModal;

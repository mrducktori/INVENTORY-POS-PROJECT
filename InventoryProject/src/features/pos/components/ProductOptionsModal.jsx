import React, { useState, useRef, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "../../../components/shared/useFocusTrap";
import {
  MAX_LINE_QTY,
  MAX_ADDON_QTY,
  resolveRecipeQuantityForSize
} from "../utils/posStockUtils";

const DEFAULT_SIZES = ["16 oz", "22 oz"];
const DEFAULT_ADDONS = ["Pearl", "Nata", "Jelly", "Pudding", "Whipped Cream", "Extra Espresso"];

const getSizeScaledQty = (recipeRow, cupSize, selectedSizeObj) =>
  resolveRecipeQuantityForSize(recipeRow, cupSize, selectedSizeObj);

const ProductOptionsModal = ({
  selectedProduct,
  editingCartItemId,
  productOptions,
  setProductOptions,
  optionsAvailability,
  optionsStock,
  productRecipes = [],
  ingredientsMap = {},
  onUpdateAddOnQty,
  onConfirm,
  onClose
}) => {
  const [limitHint, setLimitHint] = useState("");
  const [qtyInput, setQtyInput] = useState(null);
  const dialogRef = useRef(null);

  useFocusTrap(dialogRef, Boolean(selectedProduct), onClose);

  const sizesList = useMemo(() => {
    if (!optionsAvailability?.hasSizes) return [];
    const raw =
      selectedProduct?.sizes?.length > 0
        ? selectedProduct.sizes.map((s) => s.name)
        : DEFAULT_SIZES;
    const filtered = raw.filter((s) => !/^12\s*oz$/i.test(String(s || "").trim()));
    return filtered.length > 0 ? filtered : raw;
  }, [selectedProduct, optionsAvailability?.hasSizes]);

  // Auto-correct cupSize if parent state defaulted to 12 oz, and strip sugar_level
  useEffect(() => {
    if (!selectedProduct) return;
    setProductOptions((p) => {
      const needsSizeFix = optionsAvailability?.hasSizes && !sizesList.includes(p.cupSize);
      const hasSugar = Boolean(p.modifiers?.sugar_level);
      if (!needsSizeFix && !hasSugar) return p;

      const nextModifiers = { ...(p.modifiers || {}) };
      delete nextModifiers.sugar_level;

      return {
        ...p,
        ...(needsSizeFix ? { cupSize: sizesList[0] } : {}),
        modifiers: nextModifiers
      };
    });
  }, [selectedProduct, optionsAvailability?.hasSizes, sizesList, setProductOptions]);

  if (!selectedProduct) return null;

  const maxLineQty = optionsStock?.maxLineQty ?? MAX_LINE_QTY;
  const stockMax = optionsStock?.stockMax ?? MAX_LINE_QTY;
  const sizeAvailability = optionsStock?.sizeAvailability || [];
  const addonMaxMap = optionsStock?.addonMaxMap || {};

  const addonsToList =
    selectedProduct.add_ons?.length > 0
      ? selectedProduct.add_ons.map((a) => a.name)
      : DEFAULT_ADDONS;

  const availabilityLabel =
    stockMax > MAX_LINE_QTY
      ? `Available: ${stockMax} (max ${MAX_LINE_QTY})`
      : `Available: ${maxLineQty}`;

  const handleQtyInputChange = (e) => {
    const raw = e.target.value;
    if (raw === "") {
      setQtyInput("");
      return;
    }

    const val = parseInt(raw, 10);
    if (isNaN(val)) return;

    if (val > maxLineQty) {
      const clamped = Math.max(1, maxLineQty);
      setLimitHint(`Maximum available quantity is ${maxLineQty}.`);
      setProductOptions((p) => ({ ...p, qty: clamped }));
      setQtyInput(String(clamped));
      return;
    }

    setLimitHint("");
    const safeVal = Math.max(1, val);
    setQtyInput(raw);
    setProductOptions((p) => ({
      ...p,
      qty: safeVal
    }));
  };

  const handleQtyBlur = () => {
    const upper = Math.max(1, maxLineQty);
    const val = parseInt(qtyInput ?? String(productOptions.qty ?? 1), 10);
    if (isNaN(val) || val < 1) {
      setProductOptions((p) => ({ ...p, qty: 1 }));
      setLimitHint("");
    } else if (val > upper) {
      setProductOptions((p) => ({ ...p, qty: upper }));
      setLimitHint(`Maximum available quantity is ${maxLineQty}.`);
    }
    setQtyInput(null);
  };

  const displayUnitPrice = (() => {
    let price = parseFloat(selectedProduct.price) || 0;
    if (optionsAvailability.hasSizes) {
      if (selectedProduct.sizes && selectedProduct.sizes.length > 0) {
        const sz = selectedProduct.sizes.find((s) => s.name === productOptions.cupSize);
        if (sz) price += parseFloat(sz.price_add || 0);
      } else {
        if (productOptions.cupSize === "16 oz") price += 10;
        if (productOptions.cupSize === "22 oz") price += 20;
      }
    }
    if (optionsAvailability.hasAddOns) {
      Object.entries(productOptions.addOns || {}).forEach(([addonName, customerQty]) => {
        if (selectedProduct.add_ons && selectedProduct.add_ons.length > 0) {
          const ao = selectedProduct.add_ons.find((a) => a.name === addonName);
          if (ao) price += parseFloat(ao.price || 0) * (Number(customerQty) || 0);
        }
      });
    }
    return price;
  })();

  const isConfirmDisabled =
    maxLineQty <= 0 || productOptions.qty < 1 || productOptions.qty > maxLineQty;

  return createPortal(
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-xs overflow-y-auto z-[99990] p-4 flex justify-center items-center animate-[modalBackdropFadeIn_0.2s_ease-out]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-options-title"
        className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[calc(100vh-3rem)] animate-[modalPopIn_0.25s_cubic-bezier(0.16,1,0.3,1)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gray-900 text-white px-6 py-4 flex justify-between items-center">
          <h3 id="product-options-title" className="m-0 text-lg md:text-xl font-bold tracking-wide">
            {editingCartItemId ? "Edit:" : "Customize:"} {selectedProduct.name}
          </h3>
          <button
            type="button"
            className="text-gray-400 hover:text-white transition-colors bg-transparent border-none leading-none cursor-pointer p-0"
            onClick={onClose}
            aria-label="Close"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-6 overflow-y-auto max-h-[65vh] scrollbar-thin scrollbar-thumb-gray-200">
          <div className="mb-6">
            <div className="flex justify-between items-center mb-2">
              <label htmlFor="pos-item-qty" className="block text-sm font-semibold text-gray-800">Quantity</label>
              <span
                className={`text-xs font-medium tabular-nums ${
                  maxLineQty <= 0 ? "text-red-600" : "text-gray-500"
                }`}
              >
                {availabilityLabel}
              </span>
            </div>
            <div className="flex items-center gap-1 border-2 border-gray-300 rounded-xl overflow-hidden w-40">
              <button
                type="button"
                aria-label="Decrease quantity"
                className="flex-1 px-3 py-2 bg-gray-50 hover:bg-gray-100 text-gray-800 font-bold text-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer border-none"
                onClick={() => {
                  setQtyInput(null);
                  setLimitHint("");
                  setProductOptions((p) => ({ ...p, qty: Math.max(1, p.qty - 1) }));
                }}
                disabled={productOptions.qty <= 1}
              >
                −
              </button>
              <input
                id="pos-item-qty"
                type="number"
                min="1"
                max={Math.max(1, maxLineQty)}
                className="w-16 text-center text-gray-900 font-bold text-lg border-none focus:outline-none bg-white p-0 tabular-nums"
                value={qtyInput !== null ? qtyInput : String(productOptions.qty ?? 1)}
                onFocus={() => setQtyInput(String(productOptions.qty ?? 1))}
                onChange={handleQtyInputChange}
                onBlur={handleQtyBlur}
              />
              <button
                type="button"
                aria-label="Increase quantity"
                className="flex-1 px-3 py-2 bg-gray-50 hover:bg-gray-100 text-gray-800 font-bold text-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer border-none"
                onClick={() => {
                  setQtyInput(null);
                  setLimitHint("");
                  setProductOptions((p) => ({
                    ...p,
                    qty: Math.min(maxLineQty, p.qty + 1)
                  }));
                }}
                disabled={productOptions.qty >= maxLineQty || maxLineQty <= 0}
              >
                +
              </button>
            </div>
            {(limitHint || maxLineQty === 0) && (
              <p role="alert" className="mt-1.5 mb-0 text-xs font-semibold text-red-600">
                {maxLineQty === 0
                  ? `No available stock remaining${optionsStock?.limitingName ? ` (limited by ${optionsStock.limitingName})` : ""}.`
                  : limitHint}
              </p>
            )}
          </div>

          {optionsAvailability.hasSizes && (
            <div className="mb-6">
              <label className="block text-sm font-semibold text-gray-800 mb-2">Cup Size</label>
              <div className="flex gap-2 flex-wrap">
                {sizesList.map((size) => {
                  const sizeInfo = sizeAvailability.find((s) => s.name === size);
                  const hasCupLimit = Boolean(sizeInfo?.ingredientId);
                  const isSizeOut =
                    (hasCupLimit && (sizeInfo?.cupRemaining ?? 0) <= 0) ||
                    (sizeInfo?.maxForSizeRemaining ?? 1) <= 0;
                  const isSelected = productOptions.cupSize === size;

                  return (
                    <button
                      key={size}
                      type="button"
                      disabled={isSizeOut}
                      title={hasCupLimit ? `${sizeInfo.cupRemaining} cups left` : undefined}
                      className={`px-4 py-2 text-sm font-semibold rounded-xl border transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        isSelected
                          ? "bg-gray-900 text-white border-gray-900 shadow-sm"
                          : "bg-white text-gray-700 border-gray-300 hover:bg-gray-100"
                      }`}
                      onClick={() => {
                        setQtyInput(null);
                        setLimitHint("");
                        setProductOptions((p) => {
                          const nextSizeObj = selectedProduct.sizes?.find((s) => s.name === size) || null;
                          const prevStrawId = p.modifiers?.straw_ingredient_id;
                          if (prevStrawId && prevStrawId === (nextSizeObj?.straw_ingredient_id || null)) {
                            const { straw_ingredient_id: _s, straw_name: _sn, ...restMods } = p.modifiers || {};
                            return { ...p, cupSize: size, modifiers: restMods };
                          }
                          return { ...p, cupSize: size };
                        });
                      }}
                    >
                      {isSizeOut ? `${size} (Out)` : size}
                    </button>
                  );
                })}
              </div>

              {productRecipes.length > 0 && (() => {
                const selectedSizeObj = selectedProduct.sizes?.find((s) => s.name === productOptions.cupSize) || null;
                const usageEntries = productRecipes
                  .map((r) => {
                    const ing = ingredientsMap[r.ingredient_id];
                    const scaled = getSizeScaledQty(
                      r,
                      productOptions.cupSize,
                      selectedSizeObj,
                      selectedProduct.sizes || []
                    );
                    const rounded = Math.round(scaled * 100) / 100;
                    if (rounded <= 0) return null;
                    const unit = (r.recipe_unit || ing?.unit || "").toUpperCase();
                    return `${ing?.name || "Ingredient"} ${rounded}${unit ? ` ${unit}` : ""}`;
                  })
                  .filter(Boolean);
                if (usageEntries.length === 0) return null;
                return (
                  <div className="mt-2.5 px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-lg text-[11px] font-medium text-zinc-600">
                    <span className="font-bold text-zinc-800">Recipe ({productOptions.cupSize}): </span>
                    {usageEntries.slice(0, 6).join(" • ")}
                    {usageEntries.length > 6 ? ` • +${usageEntries.length - 6} more` : ""}
                  </div>
                );
              })()}
            </div>
          )}

          {(() => {
            const activeSizeObj = optionsAvailability.hasSizes
              ? (selectedProduct.sizes?.find((s) => s.name === productOptions.cupSize) || null)
              : null;
            const mods = productOptions.modifiers || {};

            const lidSection = optionsAvailability.hasSizes && activeSizeObj?.lid_ingredient_id ? (
              <div key="lid" className="mb-6">
                <label className="block text-sm font-semibold text-gray-800 mb-2">Lid</label>
                <div className="flex gap-2">
                  {[[false, "With lid"], [true, "No lid"]].map(([omit, text]) => {
                    const active = Boolean(mods.no_lid) === omit;
                    return (
                      <button
                        key={text}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setProductOptions((p) => {
                            const modifiers = { ...(p.modifiers || {}) };
                            if (omit) modifiers.no_lid = true;
                            else delete modifiers.no_lid;
                            return { ...p, modifiers };
                          })
                        }
                        className={`px-3.5 py-1.5 text-xs font-bold rounded-xl border transition-all cursor-pointer ${
                          active
                            ? "bg-gray-900 text-white border-gray-900 shadow-xs"
                            : "bg-white text-gray-700 border-gray-300 hover:bg-gray-100"
                        }`}
                      >
                        {text}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null;

            // Collect suggested straws from currently selected add-ons (qty > 0)
            const defaultStrawId = activeSizeObj?.straw_ingredient_id || null;
            const defaultStrawIng = defaultStrawId ? ingredientsMap?.[defaultStrawId] : null;
            const suggestedById = new Map();
            if (optionsAvailability.hasAddOns) {
              (selectedProduct.add_ons || []).forEach((ao) => {
                const qtySelected = Number(productOptions.addOns?.[ao.name]) || 0;
                const sugId = ao?.suggested_straw_ingredient_id;
                if (qtySelected <= 0 || !sugId) return;
                const ing = ingredientsMap?.[sugId] || null;
                if (!suggestedById.has(sugId)) {
                  suggestedById.set(sugId, {
                    id: sugId,
                    name: ing?.name || "Suggested straw",
                    usableStock: ing ? parseFloat(ing.usable_stock ?? ing.stock_quantity ?? 0) : null,
                    addOnNames: []
                  });
                }
                suggestedById.get(sugId).addOnNames.push(ao.name);
              });
            }

            const alternateSuggestions = Array.from(suggestedById.values()).filter(
              (s) => s.id !== defaultStrawId
            );
            const showStrawSection =
              (optionsAvailability.hasSizes && Boolean(defaultStrawId)) ||
              alternateSuggestions.length > 0;

            if (!showStrawSection) return lidSection;

            const isNoStraw = Boolean(mods.no_straw);
            const selectedStrawId = isNoStraw
              ? null
              : (mods.straw_ingredient_id || defaultStrawId || null);

            const selectStrawChoice = (strawId, strawName = null) => {
              setProductOptions((p) => {
                const {
                  straw_ingredient_id: _prevId,
                  straw_name: _prevName,
                  no_straw: _prevNo,
                  ...rest
                } = p.modifiers || {};
                if (strawId === "__NONE__") {
                  return { ...p, modifiers: { ...rest, no_straw: true } };
                }
                if (!strawId || strawId === defaultStrawId) {
                  return { ...p, modifiers: rest };
                }
                return {
                  ...p,
                  modifiers: {
                    ...rest,
                    straw_ingredient_id: strawId,
                    ...(strawName ? { straw_name: strawName } : {})
                  }
                };
              });
            };

            const primarySuggestion = alternateSuggestions[0] || null;
            const primaryOutOfStock =
              primarySuggestion &&
              primarySuggestion.usableStock !== null &&
              primarySuggestion.usableStock + 1e-9 < (Number(productOptions.qty) || 1);
            const primarySelected = primarySuggestion && selectedStrawId === primarySuggestion.id;

            return (
              <>
                {lidSection}
                <div className="mb-6">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <label className="block text-sm font-semibold text-gray-800 m-0">
                      Straw (take-out &amp; delivery)
                    </label>
                    {alternateSuggestions.length > 0 && (
                      <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full">
                        Add-on suggestion
                      </span>
                    )}
                  </div>

                  {primarySuggestion && (
                    <div
                      className={`mb-2.5 px-3 py-2 rounded-xl border flex items-center justify-between gap-2 transition-colors ${
                        primarySelected
                          ? "bg-gray-50 border-gray-300"
                          : "bg-indigo-50/70 border-indigo-200"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <svg
                          className={`w-4 h-4 shrink-0 ${primarySelected ? "text-gray-700" : "text-indigo-600"}`}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={2}
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                          />
                        </svg>
                        <div className="text-xs text-gray-800 leading-snug truncate">
                          <span className="text-gray-600">
                            {primarySuggestion.addOnNames.join(", ")} pairs best with{" "}
                          </span>
                          <strong className="font-bold text-gray-900">{primarySuggestion.name}</strong>
                        </div>
                      </div>
                      {!primarySelected && (
                        <button
                          type="button"
                          disabled={primaryOutOfStock}
                          onClick={() => selectStrawChoice(primarySuggestion.id, primarySuggestion.name)}
                          className="shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-gray-900 text-white hover:bg-black disabled:bg-gray-200 disabled:text-gray-400 cursor-pointer disabled:cursor-not-allowed border-none transition-colors"
                        >
                          {primaryOutOfStock ? "Out of stock" : `Use ${primarySuggestion.name}`}
                        </button>
                      )}
                    </div>
                  )}

                  {alternateSuggestions.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {defaultStrawId && (
                        <button
                          type="button"
                          aria-pressed={!isNoStraw && selectedStrawId === defaultStrawId}
                          onClick={() => selectStrawChoice(defaultStrawId)}
                          className={`px-3.5 py-1.5 text-xs font-bold rounded-xl border transition-all cursor-pointer flex items-center gap-1.5 ${
                            !isNoStraw && selectedStrawId === defaultStrawId
                              ? "bg-gray-900 text-white border-gray-900 shadow-xs"
                              : "bg-white text-gray-700 border-gray-300 hover:bg-gray-100"
                          }`}
                        >
                          <span>{defaultStrawIng?.name || "Default straw"}</span>
                          <span className="text-[10px] opacity-70 uppercase">Default</span>
                        </button>
                      )}
                      {alternateSuggestions.map((sug) => {
                        const active = !isNoStraw && selectedStrawId === sug.id;
                        const oos =
                          sug.usableStock !== null &&
                          sug.usableStock + 1e-9 < (Number(productOptions.qty) || 1);
                        return (
                          <button
                            key={sug.id}
                            type="button"
                            aria-pressed={active}
                            disabled={oos && !active}
                            onClick={() => selectStrawChoice(sug.id, sug.name)}
                            className={`px-3.5 py-1.5 text-xs font-bold rounded-xl border transition-all flex items-center gap-1.5 ${
                              oos && !active
                                ? "bg-gray-50 text-gray-400 border-gray-200 cursor-not-allowed"
                                : active
                                ? "bg-gray-900 text-white border-gray-900 shadow-xs cursor-pointer"
                                : "bg-white text-gray-800 border-indigo-300 hover:border-gray-900 cursor-pointer"
                            }`}
                          >
                            <span>{sug.name}</span>
                            <span className={`text-[10px] uppercase ${active ? "text-gray-300" : "text-indigo-600"}`}>
                              {oos ? "Out" : "Suggested"}
                            </span>
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        aria-pressed={isNoStraw}
                        onClick={() => selectStrawChoice("__NONE__")}
                        className={`px-3.5 py-1.5 text-xs font-bold rounded-xl border transition-all cursor-pointer ${
                          isNoStraw
                            ? "bg-gray-900 text-white border-gray-900 shadow-xs"
                            : "bg-white text-gray-700 border-gray-300 hover:bg-gray-100"
                        }`}
                      >
                        No straw
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      {[[false, "With straw"], [true, "No straw"]].map(([omit, text]) => {
                        const active = isNoStraw === omit;
                        return (
                          <button
                            key={text}
                            type="button"
                            aria-pressed={active}
                            onClick={() => selectStrawChoice(omit ? "__NONE__" : defaultStrawId)}
                            className={`px-3.5 py-1.5 text-xs font-bold rounded-xl border transition-all cursor-pointer ${
                              active
                                ? "bg-gray-900 text-white border-gray-900 shadow-xs"
                                : "bg-white text-gray-700 border-gray-300 hover:bg-gray-100"
                            }`}
                          >
                            {text}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            );
          })()}

          {optionsAvailability.hasAddOns && (
            <div className="mb-2">
              <div className="flex justify-between items-center mb-2">
                <label className="block text-sm font-semibold text-gray-800">Add-ons</label>
                <span className="text-xs text-gray-500 font-medium">
                  Max {MAX_ADDON_QTY} per add-on
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {addonsToList.map((addon) => {
                  const currentQty = productOptions.addOns[addon] || 0;
                  const maxAo = addonMaxMap[addon] ?? MAX_ADDON_QTY;
                  const isAddonOut = maxAo === 0 && currentQty === 0;

                  return (
                    <div
                      key={addon}
                      className={`flex flex-col p-3 rounded-xl border-2 transition-colors ${
                        isAddonOut
                          ? "bg-gray-50 border-gray-200 opacity-60"
                          : currentQty > 0
                            ? "bg-indigo-50/60 border-indigo-400"
                            : "bg-white border-gray-200"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5 mb-2">
                        <span className="text-sm font-bold text-gray-900 truncate">{addon}</span>
                        {isAddonOut && (
                          <span className="text-xs text-gray-400 shrink-0">Out</span>
                        )}
                      </div>
                      <div className="flex items-center justify-between mt-auto">
                        <button
                          type="button"
                          aria-label={`Decrease ${addon}`}
                          className="w-8 h-8 rounded-full bg-white border border-gray-300 flex items-center justify-center font-bold text-gray-700 hover:bg-gray-100 transition-colors text-base disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                          onClick={() => onUpdateAddOnQty(addon, currentQty - 1)}
                          disabled={currentQty <= 0}
                        >
                          -
                        </button>
                        <span className="font-bold text-gray-900 text-base w-7 text-center font-mono tabular-nums">
                          {currentQty}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase ${addon}`}
                          className="w-8 h-8 rounded-full bg-white border border-gray-300 flex items-center justify-center font-bold text-gray-700 hover:bg-gray-100 transition-colors text-base disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                          onClick={() => onUpdateAddOnQty(addon, currentQty + 1)}
                          disabled={currentQty >= maxAo}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="flex gap-3 px-6 py-4 bg-gray-50 border-t border-gray-200">
          <button
            type="button"
            className="flex-1 py-2.5 bg-white border border-gray-300 rounded-xl text-sm font-semibold text-gray-700 hover:bg-gray-100 transition-colors cursor-pointer"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="flex-2 py-2.5 bg-gray-900 rounded-xl text-sm font-semibold text-white hover:bg-black transition-all cursor-pointer border-none disabled:bg-gray-300 disabled:text-gray-500 disabled:cursor-not-allowed"
            onClick={onConfirm}
            disabled={isConfirmDisabled}
          >
            {`${editingCartItemId ? "Update Item" : "Add to Transaction"} (₱${(
              displayUnitPrice * productOptions.qty
            ).toFixed(2)})`}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default ProductOptionsModal;
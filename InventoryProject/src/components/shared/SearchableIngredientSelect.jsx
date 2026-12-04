import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';

/**
 * Search-as-you-type combobox for picking an ingredient, with category chips and keyboard
 * navigation. Used instead of a native <select> because ingredient lists are long.
 */
const SearchableIngredientSelect = ({
  ingredients = [],
  value = '',
  onChange,
  placeholder = 'Search or select ingredient...',
  filterExcludedIds = [],
  autoFocusNextRef = null,
  className = '',
  disabled = false,
  showCategoryFilters = true,
  id = ''
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeCategory, setActiveCategory] = useState('ALL');
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const menuRef = useRef(null);
  const [menuPos, setMenuPos] = useState(null);

  const selectedIngredient = useMemo(() => {
    return ingredients.find(ing => String(ing.id) === String(value));
  }, [ingredients, value]);

  // Guess a category chip from itemType, name, and unit.
  const categorizeIngredient = (ing) => {
    if (ing?.itemType === 'product') return 'PRODUCTS';
    const name = (ing?.name || '').toUpperCase();
    const unit = (ing?.unit || '').toUpperCase();

    if (name.includes('CUP') || name.includes('STRAW') || name.includes('LID') || unit === 'PCS') {
      return 'PACKAGING';
    }
    if (name.includes('SYRUP') || name.includes('SAUCE') || name.includes('DRIZZLE')) {
      return 'SYRUPS';
    }
    if (name.includes('MILK') || name.includes('CREAM') || name.includes('DAIRY') || name.includes('CHEESE')) {
      return 'DAIRY';
    }
    if (name.includes('TEA') || name.includes('COFFEE') || name.includes('ESPRESSO') || name.includes('BEANS')) {
      return 'BEVERAGES';
    }
    if (name.includes('POWDER') || name.includes('PEARL') || name.includes('CRUMB') || name.includes('JELLY') || name.includes('NATA') || name.includes('SUGAR') || name.includes('FRUCTOSE')) {
      return 'TOPPINGS';
    }
    return 'OTHER';
  };

  const hasProducts = useMemo(
    () => ingredients.some((ing) => ing?.itemType === 'product'),
    [ingredients]
  );

  const filteredIngredients = useMemo(() => {
    return ingredients.filter(ing => {
      if (filterExcludedIds.length > 0 && filterExcludedIds.includes(ing.id)) {
        return false;
      }

      if (activeCategory !== 'ALL') {
        const cat = categorizeIngredient(ing);
        if (cat !== activeCategory) return false;
      }

      if (!searchTerm.trim()) return true;
      const term = searchTerm.toLowerCase().trim();
      const name = (ing.name || '').toLowerCase();
      const unit = (ing.unit || '').toLowerCase();
      const category = (ing.category || '').toLowerCase();
      return name.includes(term) || unit.includes(term) || category.includes(term);
    });
  }, [ingredients, filterExcludedIds, activeCategory, searchTerm]);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (containerRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setIsOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // The menu is portaled to <body> so parents with overflow-hidden / scrolling modals can't clip it.
  // It opens upward when there is more room above the field than below.
  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    const place = () => {
      const r = containerRef.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 8;
      const above = r.top - 8;
      const up = below < 320 && above > below;
      setMenuPos({
        left: r.left,
        width: r.width,
        up,
        y: up ? window.innerHeight - r.top + 6 : r.bottom + 6,
        maxH: Math.min(340, Math.max(140, (up ? above : below) - 6))
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [isOpen]);

  // Clamp highlighted index to valid bounds of filteredIngredients
  const safeHighlightedIndex = filteredIngredients.length > 0
    ? Math.min(highlightedIndex, filteredIngredients.length - 1)
    : 0;

  const handleSelect = (ingredient) => {
    onChange(ingredient ? ingredient.id : '', ingredient);
    setIsOpen(false);
    setSearchTerm('');
    if (autoFocusNextRef && autoFocusNextRef.current) {
      setTimeout(() => {
        autoFocusNextRef.current?.focus();
        if (autoFocusNextRef.current?.select) {
          autoFocusNextRef.current.select();
        }
      }, 50);
    }
  };

  const handleClear = (e) => {
    e.stopPropagation();
    onChange('', null);
    setSearchTerm('');
    if (inputRef.current) {
      inputRef.current.focus();
    }
  };

  const handleKeyDown = (e) => {
    if (disabled) return;

    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        setIsOpen(true);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = safeHighlightedIndex < filteredIngredients.length - 1 ? safeHighlightedIndex + 1 : 0;
      setHighlightedIndex(nextIdx);
      if (listRef.current) {
        const item = listRef.current.children[nextIdx];
        if (item) item.scrollIntoView({ block: 'nearest' });
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevIdx = safeHighlightedIndex > 0 ? safeHighlightedIndex - 1 : filteredIngredients.length - 1;
      setHighlightedIndex(prevIdx);
      if (listRef.current) {
        const item = listRef.current.children[prevIdx];
        if (item) item.scrollIntoView({ block: 'nearest' });
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filteredIngredients[safeHighlightedIndex]) {
        handleSelect(filteredIngredients[safeHighlightedIndex]);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
    }
  };

  const categories = useMemo(() => [
    { id: 'ALL', label: 'All' },
    ...(hasProducts ? [{ id: 'PRODUCTS', label: 'Stocked Products' }] : []),
    { id: 'PACKAGING', label: 'Cups & Packaging' },
    { id: 'SYRUPS', label: 'Syrups' },
    { id: 'DAIRY', label: 'Milks & Dairy' },
    { id: 'BEVERAGES', label: 'Tea & Coffee' },
    { id: 'TOPPINGS', label: 'Powders & Toppings' }
  ], [hasProducts]);

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      <div 
        className={`flex items-center w-full px-3 py-2 bg-white border rounded-lg text-sm transition-all shadow-sm ${
          isOpen ? 'border-gray-900 ring-1 ring-gray-900' : 'border-gray-300 hover:border-gray-400'
        } ${disabled ? 'bg-gray-100 opacity-60 cursor-not-allowed' : 'cursor-text'}`}
        onClick={() => {
          if (!disabled) {
            setIsOpen(true);
            inputRef.current?.focus();
          }
        }}
      >
        <svg className="w-4 h-4 text-gray-400 shrink-0 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>

        <div className="flex-1 flex items-center min-w-0">
          {selectedIngredient && !isOpen ? (
            <div className="flex items-center justify-between w-full gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                {selectedIngredient.itemType === 'product' && (
                  <span className="px-1.5 py-0.5 text-[10px] font-bold bg-zinc-200 text-zinc-800 rounded uppercase shrink-0">
                    Product
                  </span>
                )}
                <span className="font-semibold text-gray-900 truncate">
                  {selectedIngredient.name}
                </span>
              </div>
              <span className="px-2 py-0.5 text-xs font-bold bg-gray-100 text-gray-700 rounded border border-gray-200 uppercase shrink-0">
                {selectedIngredient.unit}
              </span>
            </div>
          ) : (
            <input
              ref={inputRef}
              id={id}
              type="text"
              disabled={disabled}
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setHighlightedIndex(0);
                if (!isOpen) setIsOpen(true);
              }}
              onFocus={() => setIsOpen(true)}
              onKeyDown={handleKeyDown}
              placeholder={selectedIngredient ? selectedIngredient.name : placeholder}
              className="w-full bg-transparent border-none p-0 text-sm font-medium text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-0"
            />
          )}
        </div>

        <div className="flex items-center shrink-0 ml-2 gap-1">
          {selectedIngredient && (
            <button
              type="button"
              onClick={handleClear}
              className="p-1 text-gray-400 hover:text-red-600 rounded hover:bg-gray-100 transition-colors cursor-pointer"
              title="Clear selection"
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (!disabled) setIsOpen(!isOpen);
            }}
            className="p-1 text-gray-400 hover:text-gray-700 rounded transition-transform"
          >
            <svg 
              className={`w-4 h-4 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} 
              fill="none" 
              stroke="currentColor" 
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        </div>
      </div>

      {isOpen && !disabled && menuPos && createPortal(
        <div
          ref={menuRef}
          style={{
            position: 'fixed',
            left: menuPos.left,
            width: menuPos.width,
            [menuPos.up ? 'bottom' : 'top']: menuPos.y,
            zIndex: 99998,
            maxHeight: menuPos.maxH
          }}
          className="flex flex-col bg-white border border-gray-200 rounded-xl shadow-xl overflow-hidden fade-in"
        >
          {showCategoryFilters && (
            <div className="shrink-0 p-2 border-b border-gray-100 bg-gray-50/80 flex items-center gap-1.5 overflow-x-auto scrollbar-none text-xs">
              {categories.map(cat => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => { setActiveCategory(cat.id); setHighlightedIndex(0); }}
                  className={`px-2.5 py-1 rounded-md font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    activeCategory === cat.id
                      ? 'bg-gray-900 text-white shadow-xs'
                      : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          )}

          <div 
            ref={listRef}
            className="min-h-0 flex-1 max-h-60 overflow-y-auto divide-y divide-gray-50 scrollbar-thin scrollbar-thumb-gray-200"
          >
            {filteredIngredients.length > 0 ? (
              filteredIngredients.map((ing, idx) => {
                const isSelected = selectedIngredient && selectedIngredient.id === ing.id;
                const isHighlighted = idx === safeHighlightedIndex;

                return (
                  <div
                    key={ing.id}
                    onClick={() => handleSelect(ing)}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    className={`px-3 py-2.5 flex items-center justify-between cursor-pointer transition-colors ${
                      isSelected ? 'bg-amber-50/60 font-bold' : ''
                    } ${isHighlighted && !isSelected ? 'bg-gray-100/80' : ''}`}
                  >
                    <div className="flex flex-col min-w-0 pr-2">
                      <div className="flex items-center gap-2">
                        {ing.itemType === 'product' && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold bg-zinc-200 text-zinc-800 rounded uppercase shrink-0">
                            Product
                          </span>
                        )}
                        <span className="text-sm font-semibold text-gray-900 truncate">
                          {ing.name}
                        </span>
                        {isSelected && (
                          <span className="text-emerald-600 shrink-0">
                            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                            </svg>
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-gray-500 font-medium">
                        {ing.category ? `${ing.category} • ` : ''}Unit: {ing.unit} {(ing.stock_quantity !== undefined || ing.current_stock !== undefined) ? `• On Hand: ${ing.stock_quantity ?? ing.current_stock} ${ing.unit}` : ''}
                      </span>
                    </div>

                    <span className="px-2 py-0.5 text-xs font-bold bg-gray-100 text-gray-700 rounded border border-gray-200 uppercase shrink-0">
                      {ing.unit}
                    </span>
                  </div>
                );
              })
            ) : (
              <div className="py-6 px-4 text-center text-sm text-gray-500 font-medium">
                No matching ingredients found.
              </div>
            )}
          </div>

          <div className="shrink-0 px-3 py-2 bg-gray-50 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
            <span>{filteredIngredients.length} {hasProducts ? 'items' : 'ingredients'}</span>
            <span className="text-gray-400">Use ↑↓ and Enter to select</span>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default SearchableIngredientSelect;

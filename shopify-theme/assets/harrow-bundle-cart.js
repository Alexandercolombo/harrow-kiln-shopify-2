/**
 * Harrow & Kiln - Vanilla ES6 Shopify OS 2.0 Bundle Builder & AJAX Cart Drawer
 * Wrapped in an IIFE for safe Shopify Theme Editor section reloads.
 * Uses locale-safe Shopify routes, AbortController, safe JSON error parsing,
 * Section Rendering API hydration, serialized quantity mutations,
 * persistent aria-live announcements, and full modal focus preservation.
 */

(() => {
  const FOCUSABLE_SELECTOR = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(', ');

  function getRootPrefix() {
    const raw =
      (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
    return raw.endsWith('/') ? raw : `${raw}/`;
  }

  function toJsEndpoint(routeUrl, fallbackPath) {
    const base = routeUrl || `${getRootPrefix()}${fallbackPath}`;
    return base.endsWith('.js') ? base : `${base}.js`;
  }

  function formatMoney(cents, symbol = '$') {
    const whole = Math.round(cents) / 100;
    const formatted = Number.isInteger(whole) ? whole.toFixed(0) : whole.toFixed(2);
    return `${symbol}${formatted}`;
  }

  async function safeParseJson(response) {
    try {
      const text = await response.text();
      return text ? JSON.parse(text) : null;
    } catch (_) {
      return null;
    }
  }

  class HarrowCartDrawerController {
    constructor(drawerEl) {
      this.sectionId =
        (drawerEl && drawerEl.dataset.sectionId) || 'harrow-cart-drawer';
      this.cartChangeUrl = toJsEndpoint(
        drawerEl && drawerEl.dataset.cartChangeUrl,
        'cart/change'
      );
      this.cartUrl = (drawerEl && drawerEl.dataset.cartUrl) || `${getRootPrefix()}cart`;
      this.abortController = null;
      this.lastTrigger = null;
      this.inertNodes = [];
      this.previousOverflow = '';
      this.isUpdating = false;

      this.boundKeydown = this.handleKeydown.bind(this);
      this.boundClick = this.handleClick.bind(this);
      document.addEventListener('click', this.boundClick);
    }

    getDrawerElement() {
      return document.getElementById('harrow-cart-drawer');
    }

    getSectionId() {
      const drawer = this.getDrawerElement();
      return (drawer && drawer.dataset.sectionId) || this.sectionId;
    }

    getCartUrl() {
      const drawer = this.getDrawerElement();
      return (drawer && drawer.dataset.cartUrl) || this.cartUrl || `${getRootPrefix()}cart`;
    }

    announce(message) {
      const drawer = this.getDrawerElement();
      const liveNode = drawer ? drawer.querySelector('[data-drawer-live-status]') : null;
      if (!liveNode || !message) return;
      liveNode.textContent = '';
      window.requestAnimationFrame(() => {
        liveNode.textContent = message;
      });
    }

    lockBackground() {
      const drawer = this.getDrawerElement();
      if (!drawer) return;
      this.inertNodes = [];
      Array.from(document.body.children).forEach((child) => {
        if (!child.contains(drawer) && child !== drawer && !child.inert) {
          child.inert = true;
          this.inertNodes.push(child);
        }
      });
      this.previousOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      document.documentElement.classList.add('hk-drawer-open');
    }

    unlockBackground() {
      this.inertNodes.forEach((node) => {
        node.inert = false;
      });
      this.inertNodes = [];
      document.documentElement.style.overflow = this.previousOverflow;
      document.documentElement.classList.remove('hk-drawer-open');
    }

    open(triggerEl = null) {
      const drawer = this.getDrawerElement();
      if (!drawer) return;
      if (drawer.hidden) {
        this.lastTrigger = triggerEl || document.activeElement;
        drawer.hidden = false;
        this.lockBackground();
        document.addEventListener('keydown', this.boundKeydown);
      }
      const panel = drawer.querySelector('[data-drawer-panel]');
      if (panel) {
        panel.focus({ preventScroll: true });
      }
    }

    close() {
      const drawer = this.getDrawerElement();
      if (!drawer || drawer.hidden) return;
      drawer.hidden = true;
      this.unlockBackground();
      document.removeEventListener('keydown', this.boundKeydown);

      if (this.lastTrigger && typeof this.lastTrigger.focus === 'function') {
        this.lastTrigger.focus({ preventScroll: true });
      }
    }

    handleKeydown(event) {
      const drawer = this.getDrawerElement();
      if (!drawer || drawer.hidden) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        this.close();
        return;
      }

      if (event.key !== 'Tab') return;
      const focusables = Array.from(drawer.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
        (node) => node.offsetParent !== null
      );
      if (!focusables.length) return;

      const first = focusables[0];
      const last = focusables[focusables.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    handleClick(event) {
      const triggerBtn = event.target.closest('[data-cart-drawer-trigger]');
      if (triggerBtn) {
        event.preventDefault();
        this.open(triggerBtn);
        return;
      }

      const closeBtn = event.target.closest('[data-drawer-close]');
      if (closeBtn) {
        event.preventDefault();
        this.close();
        return;
      }

      const qtyBtn = event.target.closest('[data-cart-qty-change]');
      if (qtyBtn) {
        event.preventDefault();
        if (this.isUpdating || qtyBtn.disabled) return;
        const lineKey = qtyBtn.dataset.lineKey;
        const action = qtyBtn.dataset.action || '';
        const nextQty = Number.parseInt(qtyBtn.dataset.nextQty, 10);
        if (lineKey && Number.isFinite(nextQty) && nextQty >= 0) {
          this.updateLineQuantity(lineKey, nextQty, { lineKey, action });
        }
      }
    }

    setControlsDisabled(disabled) {
      const drawer = this.getDrawerElement();
      if (!drawer) return;
      drawer.querySelectorAll('[data-cart-qty-change]').forEach((btn) => {
        btn.disabled = disabled;
      });
    }

    restoreFocusAfterSwap(focusTarget) {
      const drawer = this.getDrawerElement();
      if (!drawer || drawer.hidden) return;

      if (focusTarget && focusTarget.lineKey) {
        const escapedKey = window.CSS && CSS.escape
          ? CSS.escape(focusTarget.lineKey)
          : focusTarget.lineKey.replace(/"/g, '\\"');
        const exactMatch = focusTarget.action
          ? drawer.querySelector(
              `[data-cart-qty-change][data-line-key="${escapedKey}"][data-action="${focusTarget.action}"]`
            )
          : null;
        const lineFallback = drawer.querySelector(
          `[data-cart-qty-change][data-line-key="${escapedKey}"]`
        );
        const target = exactMatch || lineFallback;
        if (target && !target.disabled) {
          target.focus({ preventScroll: true });
          return;
        }
      }

      const panel = drawer.querySelector('[data-drawer-panel]');
      if (panel) {
        panel.focus({ preventScroll: true });
      }
    }

    hydrateFromSectionHtml(sectionHtml, focusTarget = null) {
      if (!sectionHtml) return false;
      const parser = new DOMParser();
      const doc = parser.parseFromString(sectionHtml, 'text/html');
      const incomingDynamic = doc.querySelector('[data-drawer-dynamic]');
      const currentDrawer = this.getDrawerElement();
      const currentDynamic = currentDrawer
        ? currentDrawer.querySelector('[data-drawer-dynamic]')
        : null;

      if (!incomingDynamic || !currentDynamic) return false;

      currentDynamic.innerHTML = incomingDynamic.innerHTML;
      const countEl = currentDrawer.querySelector('[data-cart-count]');
      const subtotalEl = currentDrawer.querySelector('[data-cart-subtotal]');
      const countText = countEl ? countEl.textContent.trim() : '0';
      const subtotalText = subtotalEl ? subtotalEl.textContent.trim() : '';

      document.querySelectorAll('[data-cart-count-badge]').forEach((badge) => {
        badge.textContent = countText;
      });

      this.restoreFocusAfterSwap(focusTarget);
      this.announce(
        subtotalText
          ? `Bag updated: ${countText} items, subtotal ${subtotalText}.`
          : `Bag updated: ${countText} items.`
      );
      return true;
    }

    async refreshFromSectionApi(focusTarget = null) {
      const sectionId = this.getSectionId();
      const url = `${getRootPrefix()}?sections=${encodeURIComponent(sectionId)}`;

      const response = await fetch(url, {
        headers: { Accept: 'application/json' },
      });
      const sections = await safeParseJson(response);
      if (!response.ok || !sections || !sections[sectionId]) {
        return false;
      }
      return this.hydrateFromSectionHtml(sections[sectionId], focusTarget);
    }

    async updateLineQuantity(lineKey, quantity, focusTarget = null) {
      const drawer = this.getDrawerElement();
      const errorEl = drawer ? drawer.querySelector('[data-drawer-error]') : null;
      if (errorEl) {
        errorEl.hidden = true;
        errorEl.textContent = '';
      }

      this.isUpdating = true;
      this.setControlsDisabled(true);

      const sectionId = this.getSectionId();
      const endpoint = toJsEndpoint(
        drawer && drawer.dataset.cartChangeUrl,
        'cart/change'
      );

      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            id: lineKey,
            quantity,
            sections: sectionId,
            sections_url: window.location.pathname,
          }),
        });

        const payload = await safeParseJson(response);
        if (!response.ok) {
          const message =
            (payload && (payload.description || payload.message)) ||
            `Could not update bag quantity (HTTP ${response.status}).`;
          throw new Error(message);
        }

        let hydrated = false;
        if (payload && payload.sections && payload.sections[sectionId]) {
          hydrated = this.hydrateFromSectionHtml(payload.sections[sectionId], focusTarget);
        }
        if (!hydrated) {
          hydrated = await this.refreshFromSectionApi(focusTarget);
        }
        if (!hydrated) {
          window.location.assign(this.getCartUrl());
        }
      } catch (err) {
        if (errorEl) {
          errorEl.textContent =
            (err && err.message) || 'Unable to update bag right now. Please try again.';
          errorEl.hidden = false;
        }
        this.announce('Unable to update bag right now.');
      } finally {
        this.isUpdating = false;
        this.setControlsDisabled(false);
      }
    }
  }

  function ensureGlobalCartDrawer() {
    const drawerEl = document.getElementById('harrow-cart-drawer');
    if (drawerEl && !window.__harrowCartDrawer) {
      window.__harrowCartDrawer = new HarrowCartDrawerController(drawerEl);
    }
    return window.__harrowCartDrawer || null;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureGlobalCartDrawer, { once: true });
  } else {
    ensureGlobalCartDrawer();
  }

  class HarrowBundleBuilder extends HTMLElement {
    connectedCallback() {
      this.currencySymbol = this.dataset.currencySymbol || '$';
      this.cartAddUrl = toJsEndpoint(this.dataset.cartAddUrl, 'cart/add');
      this.abortController = null;
      this.listenerController = new AbortController();

      this.form = this.querySelector('[data-bundle-form]');
      this.glazeButtons = Array.from(this.querySelectorAll('[data-glaze-btn]'));
      this.tierButtons = Array.from(this.querySelectorAll('[data-tier-btn]'));
      this.errorEl = this.querySelector('[data-form-error]');
      this.submitBtn = this.querySelector('[data-submit-btn]');

      this.variants = this.readVariants();
      this.drawer = ensureGlobalCartDrawer();

      this.state = {
        option1: '',
        option2: '',
        glazeNote: '',
        tierLabel: '',
        discountBadge: '',
      };

      this.hydrateInitialState();
      this.bindEvents();
      this.renderSelectedVariant();
    }

    disconnectedCallback() {
      if (this.abortController) {
        this.abortController.abort();
      }
      if (this.listenerController) {
        this.listenerController.abort();
      }
    }

    readVariants() {
      const scriptEl = this.querySelector('[data-product-variants]');
      if (!scriptEl) return [];
      try {
        const parsed = JSON.parse(scriptEl.textContent || '[]');
        return Array.isArray(parsed) ? parsed : [];
      } catch (_) {
        return [];
      }
    }

    findVariant(option1, option2) {
      if (!this.variants.length) return null;
      return (
        this.variants.find(
          (v) =>
            (!option1 || v.option1 === option1) &&
            (!option2 || v.option2 === option2)
        ) ||
        this.variants.find((v) => option1 && v.option1 === option1) ||
        this.variants[0]
      );
    }

    hydrateInitialState() {
      const activeGlaze =
        this.glazeButtons.find((btn) => btn.classList.contains('is-active')) ||
        this.glazeButtons[0];
      if (activeGlaze) {
        this.selectGlaze(activeGlaze, false);
      }

      const activeTier =
        this.tierButtons.find((btn) => btn.classList.contains('is-active')) ||
        this.tierButtons[0];
      if (activeTier) {
        this.selectTier(activeTier, false);
      }
    }

    bindEvents() {
      const { signal } = this.listenerController;

      this.glazeButtons.forEach((btn) => {
        btn.addEventListener('click', () => this.selectGlaze(btn, true), { signal });
      });

      this.tierButtons.forEach((btn) => {
        btn.addEventListener('click', () => this.selectTier(btn, true), { signal });
      });

      if (this.form) {
        this.form.addEventListener('submit', (event) => this.handleSubmit(event), {
          signal,
        });
      }
    }

    selectGlaze(button, shouldRender) {
      this.glazeButtons.forEach((btn) => {
        const active = btn === button;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-checked', String(active));
      });

      this.state.option1 = button.dataset.optionValue || button.dataset.glazeName || '';
      this.state.glazeNote = button.dataset.glazeNote || '';

      const propGlaze = this.querySelector('[data-prop-glaze]');
      if (propGlaze) propGlaze.value = this.state.option1;

      const glazeLabelEl = this.querySelector('[data-glaze-label]');
      if (glazeLabelEl) glazeLabelEl.textContent = this.state.option1;

      const glazeNoteEl = this.querySelector('[data-glaze-note-output]');
      if (glazeNoteEl && this.state.glazeNote) {
        glazeNoteEl.textContent = this.state.glazeNote;
      }

      if (shouldRender) this.renderSelectedVariant();
    }

    selectTier(button, shouldRender) {
      this.tierButtons.forEach((btn) => {
        const active = btn === button;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-checked', String(active));
      });

      this.state.option2 = button.dataset.optionValue || button.dataset.tierLabel || '';
      this.state.tierLabel = button.dataset.tierLabel || this.state.option2;
      this.state.discountBadge = button.dataset.discountBadge || '';

      const propTier = this.querySelector('[data-prop-tier]');
      if (propTier) propTier.value = this.state.tierLabel;

      if (shouldRender) this.renderSelectedVariant();
    }

    renderSelectedVariant() {
      this.tierButtons.forEach((btn) => {
        const tierOpt = btn.dataset.optionValue || btn.dataset.tierLabel || '';
        const matchingVariant = this.findVariant(this.state.option1, tierOpt);
        const previewEl = btn.querySelector('[data-tier-price-preview]');
        if (previewEl && matchingVariant && typeof matchingVariant.price === 'number') {
          previewEl.textContent = formatMoney(matchingVariant.price, this.currencySymbol);
        }
      });

      const variant = this.findVariant(this.state.option1, this.state.option2);
      const variantInput = this.querySelector('[data-selected-variant-id]');
      const priceEl = this.querySelector('[data-bundle-price]');
      const compareEl = this.querySelector('[data-bundle-compare]');
      const savingsEl = this.querySelector('[data-bundle-savings]');
      const submitPriceEl = this.querySelector('[data-submit-price]');
      const submitLabelEl = this.querySelector('[data-submit-label]');
      const skuEl = this.querySelector('[data-summary-sku]');

      if (!variant) {
        if (this.submitBtn) this.submitBtn.disabled = true;
        if (submitLabelEl) submitLabelEl.textContent = 'Unavailable';
        return;
      }

      if (variantInput) variantInput.value = String(variant.id);
      if (skuEl) skuEl.textContent = variant.sku || variant.title || String(variant.id);

      const formattedPrice = formatMoney(variant.price, this.currencySymbol);
      if (priceEl) priceEl.textContent = formattedPrice;
      if (submitPriceEl) submitPriceEl.textContent = formattedPrice;

      const hasCompare =
        typeof variant.compare_at_price === 'number' &&
        variant.compare_at_price > variant.price;

      if (compareEl) {
        compareEl.textContent = hasCompare
          ? formatMoney(variant.compare_at_price, this.currencySymbol)
          : '';
        compareEl.hidden = !hasCompare;
      }

      if (savingsEl) {
        if (hasCompare) {
          const diff = variant.compare_at_price - variant.price;
          savingsEl.textContent = `Save ${formatMoney(diff, this.currencySymbol)}`;
          savingsEl.hidden = false;
        } else if (this.state.discountBadge) {
          savingsEl.textContent = this.state.discountBadge;
          savingsEl.hidden = false;
        } else {
          savingsEl.hidden = true;
        }
      }

      const available = Boolean(variant.available);
      if (this.submitBtn) this.submitBtn.disabled = !available;
      if (submitLabelEl) {
        submitLabelEl.textContent = available ? 'Add Set to Bag' : 'Sold Out';
      }
    }

    setSubmitting(isLoading) {
      if (!this.submitBtn) return;
      this.submitBtn.disabled = isLoading;
      this.submitBtn.setAttribute('aria-busy', String(isLoading));
      const label = this.submitBtn.querySelector('[data-submit-label]');
      if (label) {
        label.textContent = isLoading ? 'Adding Set...' : 'Add Set to Bag';
      }
    }

    showError(message) {
      if (!this.errorEl) return;
      this.errorEl.textContent = message;
      this.errorEl.hidden = !message;
    }

    async handleSubmit(event) {
      event.preventDefault();
      this.showError('');

      const variant = this.findVariant(this.state.option1, this.state.option2);
      const variantId =
        (variant && variant.id) ||
        (this.querySelector('[data-selected-variant-id]')?.value || '');

      if (!variantId || (variant && !variant.available)) {
        this.showError('Selected stoneware variant is currently unavailable.');
        return;
      }

      if (this.abortController) {
        this.abortController.abort();
      }
      this.abortController = new AbortController();
      this.setSubmitting(true);

      const drawer = this.drawer || ensureGlobalCartDrawer();
      const sectionId =
        (drawer && drawer.getSectionId()) ||
        this.dataset.cartDrawerSection ||
        'harrow-cart-drawer';

      const payload = {
        items: [
          {
            id: Number.parseInt(variantId, 10) || variantId,
            quantity: 1,
            properties: {
              'Glaze Finish': this.state.option1,
              'Bundle Tier': this.state.tierLabel,
            },
          },
        ],
        sections: sectionId,
        sections_url: window.location.pathname,
      };

      let addSucceeded = false;
      let data = null;

      try {
        const response = await fetch(this.cartAddUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          signal: this.abortController.signal,
          body: JSON.stringify(payload),
        });

        data = await safeParseJson(response);
        if (!response.ok) {
          const message =
            (data && (data.description || data.message)) ||
            `Could not add item to bag (HTTP ${response.status}).`;
          throw new Error(message);
        }
        addSucceeded = true;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        this.showError(
          (err && err.message) || 'Network interruption while adding to bag. Please retry.'
        );
        return;
      } finally {
        this.setSubmitting(false);
        this.renderSelectedVariant();
      }

      // Cart mutation succeeded; refresh drawer separately and fall back to cart page if section render fails
      if (addSucceeded) {
        const cartUrl = (drawer && drawer.getCartUrl()) || `${getRootPrefix()}cart`;
        if (!drawer) {
          window.location.assign(cartUrl);
          return;
        }
        try {
          let hydrated = false;
          if (data && data.sections && data.sections[sectionId]) {
            hydrated = drawer.hydrateFromSectionHtml(data.sections[sectionId]);
          }
          if (!hydrated) {
            hydrated = await drawer.refreshFromSectionApi();
          }
          if (hydrated) {
            drawer.open(this.submitBtn);
          } else {
            window.location.assign(cartUrl);
          }
        } catch (_) {
          window.location.assign(cartUrl);
        }
      }
    }
  }

  if (!customElements.get('harrow-bundle-builder')) {
    customElements.define('harrow-bundle-builder', HarrowBundleBuilder);
  }
})();

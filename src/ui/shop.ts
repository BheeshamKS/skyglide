/**
 * ShopPanel: skins, trails and sky themes tabs. Lists items from
 * `SHOP_CATALOG`, shows price / owned / equipped state, a color preview,
 * and calls `actions.buy(kind, id)` / `actions.equip(kind, id)`.
 *
 * OWNER: t08. Styles live in `src/ui/shop.css` (imported here).
 * Pure helpers (`buildShopCards`, `getShopItems`, `previewCss`, ...) are
 * exported so tests do not need a DOM.
 * Public API: `new ShopPanel(container, actions)`, `open()`, `close()`,
 * `refresh()`, `isOpen`, `dispose()`.
 */
import './shop.css';
import { SHOP_CATALOG, SHOP_LABELS } from '../config';
import type { BuyResult, SaveData, ShopItem, ShopKind, UIActions } from '../types';

export const SHOP_KINDS: ShopKind[] = ['skin', 'trail', 'theme'];

export type ShopItemState = 'equipped' | 'owned' | 'locked';

export interface ShopCardModel {
  item: ShopItem;
  kind: ShopKind;
  id: string;
  name: string;
  description: string;
  price: number;
  priceLabel: string;
  state: ShopItemState;
  equipped: boolean;
  owned: boolean;
  affordable: boolean;
  canBuy: boolean;
  canEquip: boolean;
  actionLabel: string;
  previewCss: string;
}

export interface ShopTabModel {
  kind: ShopKind;
  label: string;
}

/** Items for one shop tab (a shallow copy so callers cannot mutate the catalog). */
export function getShopItems(kind: ShopKind): ShopItem[] {
  const items = SHOP_CATALOG[kind];
  return items ? items.slice() : [];
}

/** Tabs in display order, labelled from `SHOP_LABELS`. */
export function getShopTabs(): ShopTabModel[] {
  return SHOP_KINDS.map((kind) => ({ kind, label: SHOP_LABELS[kind] }));
}

/** Owned ids for a shop kind (defensive against partial saves). */
export function getOwnedIds(save: SaveData, kind: ShopKind): string[] {
  const owned = save.owned;
  if (!owned) return [];
  return kind === 'skin' ? owned.skins : kind === 'trail' ? owned.trails : owned.themes;
}

/** Equipped id for a shop kind. */
export function getEquippedId(save: SaveData, kind: ShopKind): string {
  const eq = save.equipped;
  if (!eq) return '';
  return kind === 'skin' ? eq.skin : kind === 'trail' ? eq.trail : eq.theme;
}

/** Price label: "Free" for free items, otherwise "<n> orbs". */
export function formatPrice(price: number): string {
  const safe = typeof price === 'number' && Number.isFinite(price) ? Math.max(0, Math.floor(price)) : 0;
  return safe === 0 ? 'Free' : `${safe} orbs`;
}

/** CSS background value used by the preview swatch for an item. */
export function previewCss(item: ShopItem): string {
  if (item.kind === 'skin') {
    return `linear-gradient(135deg, ${item.colors.primary} 0%, ${item.colors.secondary} 52%, ${item.colors.accent} 100%)`;
  }
  if (item.kind === 'trail') {
    return `linear-gradient(90deg, ${item.colors[0]} 0%, ${item.colors[1]} 100%)`;
  }
  const palette = item.palettes.sunset;
  return `linear-gradient(180deg, ${palette.top} 0%, ${palette.horizon} 56%, ${palette.bottom} 100%)`;
}

/** Short description of the preview (used as an accessible title). */
export function previewLabel(item: ShopItem): string {
  if (item.kind === 'skin') return `${item.name} colors`;
  if (item.kind === 'trail') return `${item.name} trail colors`;
  return `${item.name} sky colors`;
}

/** Human-readable feedback for a buy attempt. */
export function getBuyMessage(result: BuyResult): string {
  if (result.ok) return result.item ? `Unlocked ${result.item.name}!` : 'Unlocked!';
  if (result.reason === 'insufficient') return 'Not enough orbs yet.';
  if (result.reason === 'owned') return 'Already owned.';
  return 'Item not found.';
}

/** Human-readable feedback for an equip attempt. */
export function getEquipMessage(ok: boolean, itemName?: string): string {
  if (ok) return itemName ? `Equipped ${itemName}.` : 'Equipped.';
  return 'You need to own this item first.';
}

/**
 * Pure view model for the current shop tab: filters `SHOP_CATALOG` by kind
 * and resolves owned / equipped / locked state, affordability and labels.
 */
export function buildShopCards(save: SaveData, kind: ShopKind): ShopCardModel[] {
  const owned = getOwnedIds(save, kind);
  const equippedId = getEquippedId(save, kind);
  const orbs = typeof save.orbs === 'number' && Number.isFinite(save.orbs) ? Math.max(0, Math.floor(save.orbs)) : 0;

  return getShopItems(kind).map((item) => {
    const price = typeof item.price === 'number' && Number.isFinite(item.price) ? Math.max(0, Math.floor(item.price)) : 0;
    const isOwned = owned.includes(item.id);
    const isEquipped = isOwned && equippedId === item.id;
    const affordable = isOwned || orbs >= price;
    const state: ShopItemState = isEquipped ? 'equipped' : isOwned ? 'owned' : 'locked';
    const canBuy = !isOwned && orbs >= price;
    const canEquip = isOwned && !isEquipped;
    const priceLabel = formatPrice(price);
    const actionLabel = isEquipped ? 'Equipped' : isOwned ? 'Equip' : `Buy · ${priceLabel}`;
    return {
      item,
      kind,
      id: item.id,
      name: item.name,
      description: item.description,
      price,
      priceLabel,
      state,
      equipped: isEquipped,
      owned: isOwned,
      affordable,
      canBuy,
      canEquip,
      actionLabel,
      previewCss: previewCss(item),
    };
  });
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function stateLabel(state: ShopItemState): string {
  if (state === 'equipped') return 'Equipped';
  if (state === 'owned') return 'Owned';
  return 'Locked';
}

export class ShopPanel {
  private readonly el: HTMLDivElement;
  private readonly tabsEl: HTMLDivElement;
  private readonly gridEl: HTMLDivElement;
  private readonly bankEl: HTMLElement;
  private readonly closeEl: HTMLButtonElement;
  private readonly messageEl: HTMLDivElement;
  private readonly tabs: { kind: ShopKind; el: HTMLButtonElement }[] = [];
  private activeKind: ShopKind = 'skin';
  private opened = false;
  private disposed = false;
  private keyAttached = false;

  constructor(
    container: HTMLElement,
    private readonly actions: UIActions,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'shop-panel';
    this.el.setAttribute('role', 'region');
    this.el.setAttribute('aria-label', 'Shop');
    this.el.setAttribute('aria-hidden', 'true');
    this.el.innerHTML = `
      <div class="shop-head">
        <div class="shop-tabs" role="tablist" aria-label="Shop categories"></div>
        <div class="shop-head-right">
          <div class="shop-bank" aria-label="Orb balance"><span class="shop-orb-dot" aria-hidden="true"></span><span data-shop="bank">0</span><span class="shop-bank-label">orbs</span></div>
          <button type="button" class="shop-close" aria-label="Close shop">&#10005;</button>
        </div>
      </div>
      <div class="shop-grid" role="tabpanel"></div>
      <div class="shop-message" role="status" aria-live="polite"></div>
    `;
    container.appendChild(this.el);

    this.tabsEl = this.el.querySelector('.shop-tabs') as HTMLDivElement;
    this.gridEl = this.el.querySelector('.shop-grid') as HTMLDivElement;
    this.bankEl = this.el.querySelector('[data-shop="bank"]') as HTMLElement;
    this.closeEl = this.el.querySelector('.shop-close') as HTMLButtonElement;
    this.messageEl = this.el.querySelector('.shop-message') as HTMLDivElement;

    for (const { kind, label } of getShopTabs()) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'shop-tab';
      tab.dataset.kind = kind;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', 'false');
      tab.textContent = label;
      tab.addEventListener('click', () => this.selectTab(kind));
      this.tabsEl.appendChild(tab);
      this.tabs.push({ kind, el: tab });
    }

    this.gridEl.addEventListener('click', this.onGridClick);
    this.tabsEl.addEventListener('keydown', this.onTabsKeyDown);
    this.closeEl.addEventListener('click', this.onCloseClick);
  }

  get isOpen(): boolean {
    return this.opened;
  }

  open(): void {
    if (this.disposed) return;
    this.opened = true;
    this.el.classList.add('open');
    this.el.setAttribute('aria-hidden', 'false');
    this.messageEl.textContent = '';
    this.attachKey();
    this.refresh();
    const active = this.tabs.find((t) => t.kind === this.activeKind);
    if (active && typeof active.el.focus === 'function') active.el.focus();
  }

  close(): void {
    this.opened = false;
    this.el.classList.remove('open');
    this.el.setAttribute('aria-hidden', 'true');
    this.detachKey();
    this.messageEl.textContent = '';
  }

  /** Rebuild item cards from the current save. */
  refresh(): void {
    if (this.disposed) return;
    const save = this.actions.getSave();
    const orbs = typeof save.orbs === 'number' && Number.isFinite(save.orbs) ? Math.max(0, Math.floor(save.orbs)) : 0;
    this.bankEl.textContent = String(orbs);

    for (const tab of this.tabs) {
      const active = tab.kind === this.activeKind;
      tab.el.classList.toggle('active', active);
      tab.el.setAttribute('aria-selected', active ? 'true' : 'false');
      tab.el.tabIndex = active ? 0 : -1;
    }

    const cards = buildShopCards(save, this.activeKind);
    this.gridEl.innerHTML = cards
      .map((card) => {
        const pattern = card.item.kind === 'skin' ? `pattern-${card.item.pattern}` : '';
        const action = card.equipped
          ? `<span class="shop-tag equipped">Equipped</span>`
          : card.owned
            ? `<button type="button" class="shop-btn" data-action="equip" data-kind="${card.kind}" data-id="${esc(card.id)}">Equip</button>`
            : `<button type="button" class="shop-btn primary" data-action="buy" data-kind="${card.kind}" data-id="${esc(card.id)}"${
                card.canBuy ? '' : ' disabled'
              }>${esc(card.actionLabel)}</button>`;
        return `
          <article class="shop-card ${card.state}${card.equipped ? ' equipped' : ''}" role="listitem" data-id="${esc(card.id)}" data-kind="${card.kind}">
            <div class="shop-swatch shop-swatch-${card.kind} ${pattern}" style="background: ${card.previewCss};" role="img" aria-label="${esc(
              previewLabel(card.item),
            )}"></div>
            <div class="shop-card-head">
              <h3 class="shop-name">${esc(card.name)}</h3>
              <span class="shop-state shop-state-${card.state}">${stateLabel(card.state)}</span>
            </div>
            <p class="shop-desc">${esc(card.description)}</p>
            <div class="shop-card-foot">
              <span class="shop-price"><span class="shop-orb-dot" aria-hidden="true"></span>${esc(card.priceLabel)}</span>
              ${action}
            </div>
          </article>
        `;
      })
      .join('');
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachKey();
    this.gridEl.removeEventListener('click', this.onGridClick);
    this.tabsEl.removeEventListener('keydown', this.onTabsKeyDown);
    this.closeEl.removeEventListener('click', this.onCloseClick);
    this.el.remove();
  }

  private selectTab(kind: ShopKind): void {
    if (this.activeKind === kind && this.opened) return;
    this.activeKind = kind;
    this.messageEl.textContent = '';
    this.refresh();
  }

  private focusTab(offset: number): void {
    const index = this.tabs.findIndex((t) => t.kind === this.activeKind);
    const next = this.tabs[(index + offset + this.tabs.length) % this.tabs.length];
    if (!next) return;
    this.selectTab(next.kind);
    if (typeof next.el.focus === 'function') next.el.focus();
  }

  private attachKey(): void {
    if (this.keyAttached || typeof document === 'undefined') return;
    document.addEventListener('keydown', this.onKeyDown);
    this.keyAttached = true;
  }

  private detachKey(): void {
    if (!this.keyAttached || typeof document === 'undefined') return;
    document.removeEventListener('keydown', this.onKeyDown);
    this.keyAttached = false;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.opened || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    this.closeWithBack();
  };

  private onTabsKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      this.focusTab(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      this.focusTab(-1);
    }
  };

  private onCloseClick = (): void => {
    this.closeWithBack();
  };

  /** Close locally and, when mounted inside a screen, trigger its Back button. */
  private closeWithBack(): void {
    const screen = this.el.closest('.screen');
    const back = screen ? screen.querySelector<HTMLElement>('[data-nav="back"]') : null;
    if (back) {
      back.click();
      if (this.opened) this.close();
    } else {
      this.close();
    }
  }

  private onGridClick = (e: MouseEvent): void => {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!target || target.hasAttribute('disabled')) return;
    const kind = target.dataset.kind as ShopKind;
    const id = target.dataset.id ?? '';
    if (!SHOP_KINDS.includes(kind)) return;
    const item = getShopItems(kind).find((entry) => entry.id === id);

    if (target.dataset.action === 'buy') {
      const result = this.actions.buy(kind, id);
      this.messageEl.textContent = getBuyMessage(result);
    } else if (target.dataset.action === 'equip') {
      const ok = this.actions.equip(kind, id);
      this.messageEl.textContent = getEquipMessage(ok, item?.name);
    }
    this.refresh();
  };
}

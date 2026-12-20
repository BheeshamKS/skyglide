/**
 * ShopPanel: skins, trails and sky themes tabs. Lists items from
 * `SHOP_CATALOG`, shows price / owned / equipped state and calls
 * `actions.buy(kind, id)` / `actions.equip(kind, id)`.
 *
 * OWNER: t08 (shop logic + UI). May add `src/ui/shop.css` (imported from this file).
 * Baseline stub by lead: working list with buy / equip buttons.
 * Keep the public API stable: `new ShopPanel(container, actions)`, `open()`, `close()`, `refresh()`, `isOpen`, `dispose()`.
 */
import { SHOP_CATALOG, SHOP_LABELS } from '../config';
import type { ShopKind, UIActions } from '../types';

const KINDS: ShopKind[] = ['skin', 'trail', 'theme'];

export class ShopPanel {
  private readonly el: HTMLDivElement;
  private readonly tabsEl: HTMLDivElement;
  private readonly gridEl: HTMLDivElement;
  private readonly bankEl: HTMLElement;
  private readonly messageEl: HTMLDivElement;
  private activeKind: ShopKind = 'skin';
  private opened = false;

  constructor(
    container: HTMLElement,
    private readonly actions: UIActions,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'shop-panel';
    this.el.innerHTML = `
      <div class="shop-head">
        <div class="shop-tabs" role="tablist"></div>
        <div class="shop-bank"><span class="hud-orb-dot"></span><span data-shop="bank">0</span></div>
      </div>
      <div class="shop-grid" role="list"></div>
      <div class="shop-message" aria-live="polite"></div>
    `;
    container.appendChild(this.el);

    this.tabsEl = this.el.querySelector('.shop-tabs') as HTMLDivElement;
    this.gridEl = this.el.querySelector('.shop-grid') as HTMLDivElement;
    this.bankEl = this.el.querySelector('[data-shop="bank"]') as HTMLElement;
    this.messageEl = this.el.querySelector('.shop-message') as HTMLDivElement;

    for (const kind of KINDS) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'shop-tab';
      tab.dataset.kind = kind;
      tab.textContent = SHOP_LABELS[kind];
      tab.addEventListener('click', () => {
        this.activeKind = kind;
        this.refresh();
      });
      this.tabsEl.appendChild(tab);
    }

    this.gridEl.addEventListener('click', this.onGridClick);
  }

  get isOpen(): boolean {
    return this.opened;
  }

  open(): void {
    this.opened = true;
    this.el.classList.add('open');
    this.messageEl.textContent = '';
    this.refresh();
  }

  close(): void {
    this.opened = false;
    this.el.classList.remove('open');
  }

  /** Rebuild item cards from the current save. */
  refresh(): void {
    const save = this.actions.getSave();
    this.bankEl.textContent = String(save.orbs);

    for (const tab of this.tabsEl.children) {
      tab.classList.toggle('active', (tab as HTMLElement).dataset.kind === this.activeKind);
    }

    const owned = this.activeKind === 'skin' ? save.owned.skins : this.activeKind === 'trail' ? save.owned.trails : save.owned.themes;
    const equippedId =
      this.activeKind === 'skin' ? save.equipped.skin : this.activeKind === 'trail' ? save.equipped.trail : save.equipped.theme;

    const cards: string[] = [];
    for (const item of SHOP_CATALOG[this.activeKind]) {
      const isOwned = owned.includes(item.id);
      const isEquipped = equippedId === item.id;
      const swatch =
        item.kind === 'skin'
          ? `background: linear-gradient(135deg, ${item.colors.primary}, ${item.colors.secondary} 55%, ${item.colors.accent})`
          : item.kind === 'trail'
            ? `background: linear-gradient(90deg, ${item.colors[0]}, ${item.colors[1]})`
            : `background: linear-gradient(180deg, ${item.palettes.sunset.top}, ${item.palettes.sunset.horizon} 60%, ${item.palettes.sunset.bottom})`;
      const action = isEquipped
        ? `<span class="shop-tag">Equipped</span>`
        : isOwned
          ? `<button type="button" class="btn small" data-action="equip" data-kind="${this.activeKind}" data-id="${item.id}">Equip</button>`
          : `<button type="button" class="btn small primary" data-action="buy" data-kind="${this.activeKind}" data-id="${item.id}" ${save.orbs < item.price ? 'disabled' : ''}>${item.price} orbs</button>`;

      cards.push(`
        <div class="shop-card ${isEquipped ? 'equipped' : ''}">
          <div class="shop-swatch" style="${swatch}"></div>
          <div class="shop-name">${item.name}</div>
          <div class="shop-desc">${item.description}</div>
          <div class="shop-action">${action}</div>
        </div>
      `);
    }
    this.gridEl.innerHTML = cards.join('');
  }

  dispose(): void {
    this.gridEl.removeEventListener('click', this.onGridClick);
    this.el.remove();
  }

  private onGridClick = (e: MouseEvent): void => {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!target) return;
    const kind = target.dataset.kind as ShopKind;
    const id = target.dataset.id ?? '';
    if (target.dataset.action === 'buy') {
      const result = this.actions.buy(kind, id);
      if (!result.ok) {
        this.messageEl.textContent =
          result.reason === 'insufficient' ? 'Not enough orbs yet.' : result.reason === 'owned' ? 'Already owned.' : 'Item not found.';
      } else {
        this.messageEl.textContent = `Unlocked ${result.item?.name ?? 'item'}!`;
      }
    } else if (target.dataset.action === 'equip') {
      this.actions.equip(kind, id);
      this.messageEl.textContent = 'Equipped.';
    }
    this.refresh();
  };
}

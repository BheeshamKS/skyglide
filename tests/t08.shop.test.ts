import { describe, expect, it } from 'vitest';
import { SHOP_CATALOG, SHOP_LABELS, SKINS, SKY_THEMES, TRAILS } from '../src/config';
import {
  buildShopCards,
  formatPrice,
  getBuyMessage,
  getEquipMessage,
  getEquippedId,
  getOwnedIds,
  getShopItems,
  getShopTabs,
  previewCss,
  previewLabel,
} from '../src/ui/shop';
import { defaultSave } from '../src/systems/save';
import type { BuyResult, ShopKind } from '../src/types';

describe('shop tab filtering', () => {
  it('returns only items of the requested kind', () => {
    const kinds: ShopKind[] = ['skin', 'trail', 'theme'];
    const expected: Record<ShopKind, number> = {
      skin: SKINS.length,
      trail: TRAILS.length,
      theme: SKY_THEMES.length,
    };
    for (const kind of kinds) {
      const items = getShopItems(kind);
      expect(items).toHaveLength(expected[kind]);
      expect(items.every((item) => item.kind === kind)).toBe(true);
    }
    expect(getShopItems('skin')).toHaveLength(6);
    expect(getShopItems('trail')).toHaveLength(5);
    expect(getShopItems('theme')).toHaveLength(5);
  });

  it('builds cards for the active tab only', () => {
    const save = defaultSave();
    for (const kind of ['skin', 'trail', 'theme'] as ShopKind[]) {
      const cards = buildShopCards(save, kind);
      expect(cards).toHaveLength(SHOP_CATALOG[kind].length);
      expect(cards.every((card) => card.kind === kind)).toBe(true);
      expect(cards.every((card) => card.id === card.item.id)).toBe(true);
    }
    expect(buildShopCards(save, 'skin').map((c) => c.id)).toEqual(SKINS.map((s) => s.id));
    expect(buildShopCards(save, 'trail').map((c) => c.id)).toEqual(TRAILS.map((t) => t.id));
    expect(buildShopCards(save, 'theme').map((c) => c.id)).toEqual(SKY_THEMES.map((t) => t.id));
  });

  it('labels the three tabs from SHOP_LABELS', () => {
    const tabs = getShopTabs();
    expect(tabs.map((t) => t.kind)).toEqual(['skin', 'trail', 'theme']);
    expect(tabs.map((t) => t.label)).toEqual([SHOP_LABELS.skin, SHOP_LABELS.trail, SHOP_LABELS.theme]);
    expect(tabs[0].label).toBe('Skins');
    expect(tabs[1].label).toBe('Trails');
  });

  it('returns a copy of the catalog list that cannot mutate config', () => {
    const items = getShopItems('skin');
    items.pop();
    expect(getShopItems('skin')).toHaveLength(SKINS.length);
  });
});

describe('shop card state', () => {
  it('marks the default item equipped and the rest locked when orbs are 0', () => {
    const save = defaultSave();
    const cards = buildShopCards(save, 'skin');
    const equipped = cards.find((c) => c.id === 'ivory-crane');
    const locked = cards.find((c) => c.id === 'coral-finch');
    expect(equipped?.state).toBe('equipped');
    expect(equipped?.equipped).toBe(true);
    expect(equipped?.owned).toBe(true);
    expect(equipped?.canBuy).toBe(false);
    expect(equipped?.canEquip).toBe(false);
    expect(equipped?.actionLabel).toBe('Equipped');
    expect(equipped?.priceLabel).toBe('Free');

    expect(locked?.state).toBe('locked');
    expect(locked?.owned).toBe(false);
    expect(locked?.affordable).toBe(false);
    expect(locked?.canBuy).toBe(false);
    expect(locked?.canEquip).toBe(false);
    expect(locked?.price).toBe(80);
    expect(locked?.priceLabel).toBe('80 orbs');
    expect(locked?.actionLabel).toBe('Buy · 80 orbs');
  });

  it('enables buying only when the orb balance covers the price', () => {
    const save = defaultSave();
    save.orbs = 100;
    const cards = buildShopCards(save, 'skin');
    const affordable = cards.find((c) => c.id === 'coral-finch');
    const expensive = cards.find((c) => c.id === 'mint-heron');
    expect(affordable?.state).toBe('locked');
    expect(affordable?.affordable).toBe(true);
    expect(affordable?.canBuy).toBe(true);
    expect(expensive?.price).toBe(120);
    expect(expensive?.affordable).toBe(false);
    expect(expensive?.canBuy).toBe(false);
    expect(expensive?.state).toBe('locked');

    save.orbs = 120;
    const exact = buildShopCards(save, 'skin').find((c) => c.id === 'mint-heron');
    expect(exact?.affordable).toBe(true);
    expect(exact?.canBuy).toBe(true);

    save.orbs = 119;
    const tooLow = buildShopCards(save, 'skin').find((c) => c.id === 'mint-heron');
    expect(tooLow?.affordable).toBe(false);
    expect(tooLow?.canBuy).toBe(false);
    expect(tooLow?.state).toBe('locked');
  });

  it('shows owned (not equipped) items with an equip action', () => {
    const save = defaultSave();
    save.orbs = 1000;
    save.owned.skins.push('coral-finch');
    const cards = buildShopCards(save, 'skin');
    const owned = cards.find((c) => c.id === 'coral-finch');
    expect(owned?.state).toBe('owned');
    expect(owned?.owned).toBe(true);
    expect(owned?.equipped).toBe(false);
    expect(owned?.canBuy).toBe(false);
    expect(owned?.canEquip).toBe(true);
    expect(owned?.actionLabel).toBe('Equip');
  });

  it('shows equipped items as equipped even when they are not the default', () => {
    const save = defaultSave();
    save.owned.trails.push('teal-comet');
    save.equipped.trail = 'teal-comet';
    const cards = buildShopCards(save, 'trail');
    const equipped = cards.find((c) => c.id === 'teal-comet');
    const defaultTrail = cards.find((c) => c.id === 'sunset-ribbon');
    expect(equipped?.state).toBe('equipped');
    expect(equipped?.canEquip).toBe(false);
    expect(defaultTrail?.state).toBe('owned');
    expect(defaultTrail?.canEquip).toBe(true);
  });

  it('resolves owned and equipped ids per kind', () => {
    const save = defaultSave();
    expect(getOwnedIds(save, 'skin')).toEqual(['ivory-crane']);
    expect(getOwnedIds(save, 'trail')).toEqual(['sunset-ribbon']);
    expect(getOwnedIds(save, 'theme')).toEqual(['golden-hour']);
    expect(getEquippedId(save, 'skin')).toBe('ivory-crane');
    expect(getEquippedId(save, 'trail')).toBe('sunset-ribbon');
    expect(getEquippedId(save, 'theme')).toBe('golden-hour');
  });

  it('handles corrupt orb balances safely', () => {
    const save = defaultSave();
    save.orbs = -25;
    const lockedCards = buildShopCards(save, 'skin').filter((c) => c.id !== 'ivory-crane');
    expect(lockedCards.length).toBe(SKINS.length - 1);
    expect(lockedCards.every((c) => c.state === 'locked' && !c.canBuy && !c.affordable)).toBe(true);
    save.orbs = Number.NaN;
    expect(buildShopCards(save, 'skin').find((c) => c.id === 'coral-finch')?.canBuy).toBe(false);
  });
});

describe('shop previews and labels', () => {
  it('formats prices', () => {
    expect(formatPrice(0)).toBe('Free');
    expect(formatPrice(80)).toBe('80 orbs');
    expect(formatPrice(80.9)).toBe('80 orbs');
    expect(formatPrice(-10)).toBe('Free');
    expect(formatPrice(Number.NaN)).toBe('Free');
  });

  it('builds a color preview for every item kind', () => {
    const skin = SKINS[0];
    const skinCss = previewCss(skin);
    expect(skinCss).toContain(skin.colors.primary);
    expect(skinCss).toContain(skin.colors.accent);
    expect(skinCss).toContain('gradient');

    const trail = TRAILS[1];
    const trailCss = previewCss(trail);
    expect(trailCss).toContain(trail.colors[0]);
    expect(trailCss).toContain(trail.colors[1]);

    const theme = SKY_THEMES[0];
    const themeCss = previewCss(theme);
    expect(themeCss).toContain(theme.palettes.sunset.top);
    expect(themeCss).toContain(theme.palettes.sunset.horizon);
    expect(themeCss).toContain(theme.palettes.sunset.bottom);

    expect(previewLabel(skin)).toContain(skin.name);
    expect(previewLabel(trail)).toContain(trail.name);
    expect(previewLabel(theme)).toContain(theme.name);
  });

  it('maps buy and equip results to clear feedback messages', () => {
    const item = SKINS[1];
    const success: BuyResult = { ok: true, item };
    expect(getBuyMessage(success)).toBe(`Unlocked ${item.name}!`);
    expect(getBuyMessage({ ok: false, reason: 'insufficient', item })).toBe('Not enough orbs yet.');
    expect(getBuyMessage({ ok: false, reason: 'owned', item })).toBe('Already owned.');
    expect(getBuyMessage({ ok: false, reason: 'unknown' })).toBe('Item not found.');
    expect(getEquipMessage(true, item.name)).toBe(`Equipped ${item.name}.`);
    expect(getEquipMessage(true)).toBe('Equipped.');
    expect(getEquipMessage(false, item.name)).toBe('You need to own this item first.');
  });
});

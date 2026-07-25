import type { ProductCatalogDictionaries } from '../../api/services/products';

export type OwnerSelectOption = ProductCatalogDictionaries['owners'][number];

export function skuOwnerOptions(catalog: ProductCatalogDictionaries) {
  return (catalog.salesUnitOwners ?? []).length > 0 ? (catalog.salesUnitOwners ?? []) : (catalog.owners ?? []);
}

export function ownerText(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function ownerMatchesValue(owner: OwnerSelectOption, value: string) {
  return owner.id === value || owner.label === value || owner.name === value;
}

export function ownerSelectValue(options: OwnerSelectOption[], value: unknown) {
  const requested = ownerText(value);
  if (!requested) {
    return '';
  }
  return options.find((owner) => ownerMatchesValue(owner, requested))?.id ?? requested;
}

export function ownerSubmitValue(options: OwnerSelectOption[], value: unknown) {
  const requested = ownerText(value);
  if (!requested) {
    return '';
  }
  return options.find((owner) => ownerMatchesValue(owner, requested))?.id ?? requested;
}

export function ownerOptionsWithCurrentValue(options: OwnerSelectOption[], value: unknown) {
  const requested = ownerText(value);
  if (!requested || options.some((owner) => ownerMatchesValue(owner, requested))) {
    return options;
  }
  return [
    {
      id: requested,
      name: requested,
      role: '历史负责人',
      label: requested,
      status: '启用'
    },
    ...options
  ];
}

export function normalizedQuantityValue(value: unknown, min = 1) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min) {
    return String(min);
  }
  return String(Math.trunc(parsed));
}

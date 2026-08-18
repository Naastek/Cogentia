import { createHash } from 'node:crypto';

function text(value: unknown) {
    return typeof value === 'string' ? value.trim() : '';
}

export function normalizeOutboundAmountIdentity(value: unknown) {
    return text(value).normalize('NFKC').trim().toLocaleLowerCase();
}

export function outboundPackageIdentity(input: {
    warehouseId: unknown;
    shopId: unknown;
    orderNo: unknown;
    expressNo: unknown;
    settlementMonth: unknown;
}) {
    return [input.warehouseId, input.shopId, input.orderNo, input.expressNo, input.settlementMonth]
        .map(normalizeOutboundAmountIdentity)
        .join('\u001f');
}

export function outboundAmountGroupId(identity: string) {
    return `OAG-${createHash('sha256').update(identity).digest('hex').slice(0, 16).toUpperCase()}`;
}

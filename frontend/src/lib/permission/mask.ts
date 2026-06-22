export type MaskCategory = 'amount' | 'cost' | 'profit' | 'apiKey' | 'contact' | 'phone' | 'generic';

export function maskSensitiveValue(category: MaskCategory = 'generic') {
  switch (category) {
    case 'amount':
    case 'cost':
    case 'profit':
      return '¥••••';
    case 'apiKey':
      return 'sk_••••';
    case 'phone':
      return '•••-••••-••••';
    case 'contact':
      return '••••';
    default:
      return '••••';
  }
}

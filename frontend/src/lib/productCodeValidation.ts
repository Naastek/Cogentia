const productCodePattern = /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/;

export const PRODUCT_CODE_MAX_LENGTH = 64;
export const PRODUCT_CODE_REQUIRED_MESSAGE = '产品编码为必填项。';
export const PRODUCT_CODE_INVALID_MESSAGE = '产品编码需为 1-64 位大写字母、数字或连字符，不能以连字符开头或结尾。';

export function normalizeProductCodeInput(value: unknown) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim().toUpperCase() : '';
}

export function validateProductCodeInput(value: unknown) {
  const productCode = normalizeProductCodeInput(value);
  if (!productCode) {
    return { productCode, error: PRODUCT_CODE_REQUIRED_MESSAGE };
  }
  if (productCode.length > PRODUCT_CODE_MAX_LENGTH || !productCodePattern.test(productCode)) {
    return { productCode, error: PRODUCT_CODE_INVALID_MESSAGE };
  }
  return { productCode, error: null };
}

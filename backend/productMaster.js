import mongoose from 'mongoose';

const ProductMasterSchema = new mongoose.Schema({
  productCode: { type: Number, required: true, unique: true, index: true },
  productName: { type: String, required: true },
  subgrpCode: { type: Number, required: true, default: 1 },
  subgrpName: { type: String, required: true, default: 'Milk Packets' },
  maingrpCode: { type: Number, required: true, default: 2 },
  maingrpName: { type: String, required: true, default: 'Products' },
  shortName: { type: String, default: '' },
  groupUnit: { type: String, required: true, default: 'kgs' },
  groupNos: { type: Number, required: true, default: 1 },
  groupValue: { type: Number, required: true, default: 1.0 },
  group: { type: String, required: true, default: 'General' },
  unit: { type: String, required: true, default: 'Kg' },
  packSizeMultiplier: { type: Number, required: true, default: 1.0 }
}, { timestamps: true });

export const ProductMaster = mongoose.model('ProductMaster', ProductMasterSchema);

/**
 * Convert a human-readable group name (e.g. "Ghee Biscuit", "Skimmed Milk Powder", "SNP")
 * into a stable camelCase key for mbsProductGroups.
 */
export function toGroupKey(label) {
  const cleaned = String(label || '')
    .trim()
    .replace(/[^a-zA-Z0-9\s]+/g, ' ')
    .trim();
  if (!cleaned) return '';

  const parts = cleaned.split(/\s+/);
  return parts
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx === 0) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join('');
}

/**
 * Resolve normalized dashboard group key, display name, and unit strictly from a DB ProductMaster record.
 */
export function resolveGroupMeta(masterInfo) {
  const rawGroup = String(masterInfo?.group || masterInfo?.subgrpName || '').trim();
  const subName = String(masterInfo?.subgrpName || '').trim();
  const groupKey = toGroupKey(rawGroup);
  const unit = masterInfo?.unit || (String(masterInfo?.groupUnit || '').toLowerCase() === 'ltr' ? 'L' : 'Kg');
  const isUsage = subName.toLowerCase() === 'surplus';

  return {
    groupKey,
    groupName: rawGroup,
    subgrpName: subName,
    unit,
    isUsage
  };
}

/**
 * Helper to calculate converted Group Value (SKU) based on subgroup conversion rules:
 * - Ghee (Subgroup 5): sku = sku * 0.9
 * - Curd (Subgroup 2): sku = sku * 1.03 for liter items
 */
export function calculateSkuGroupValue({ subgrpCode, subgrpName, baseValue, groupUnit }) {
  const val = Number(baseValue) || 0;
  const subCode = Number(subgrpCode);
  const subName = (subgrpName || '').toLowerCase();
  const unit = (groupUnit || '').toLowerCase();

  if ((subCode === 5 || subName.includes('ghee')) && !subName.includes('biscuit')) {
    return Number((val * 0.9).toFixed(4));
  }

  if (subCode === 2 || subName.includes('curd')) {
    if (unit === 'ltr' || unit === 'l') {
      return Number((val * 1.03).toFixed(4));
    }
    return val;
  }

  return val;
}

/**
 * Load all ProductMaster mappings directly from MongoDB.
 */
export async function getProductMasterMap() {
  if (mongoose.connection.readyState !== 1) {
    throw new Error('Database connection is not ready');
  }

  const items = await ProductMaster.find().lean();
  const map = new Map();
  for (const item of items) {
    map.set(Number(item.productCode), item);
  }
  return map;
}

/**
 * Merge ProductMaster records into an existing mbsProductGroups object without
 * overwriting saved totals or entered quantities for existing products.
 */
export function mergeProductMasterIntoGroups(existingGroups = {}, masterItems = []) {
  const merged = {};

  for (const [k, grp] of Object.entries(existingGroups || {})) {
    if (!grp || k === 'other' || String(grp.groupName || '').trim().toLowerCase() === 'other') {
      continue;
    }
    merged[k] = {
      ...grp,
      products: Array.isArray(grp.products) ? grp.products.map(p => ({ ...p })) : undefined
    };
  }

  for (const item of masterItems) {
    const { groupKey, groupName, subgrpName, unit, isUsage } = resolveGroupMeta(item);
    if (!groupKey || groupKey === 'other') continue;

    const rawGroupVal = Number(item.groupValue);
    const rawPackMult = Number(item.packSizeMultiplier);
    const packSize = (item.groupValue !== undefined && item.groupValue !== null && rawGroupVal > 0)
      ? rawGroupVal
      : (rawPackMult > 0 ? rawPackMult : 1.0);

    if (!merged[groupKey]) {
      merged[groupKey] = {
        totalOB: 0,
        totalNetProd: 0,
        totalInvQty: 0,
        totalCB: 0,
        unit,
        groupName,
        subgrpName,
        isUsage,
        products: []
      };
    }

    const targetGroup = merged[groupKey];
    if (!targetGroup.groupName) targetGroup.groupName = groupName;
    if (!targetGroup.subgrpName && subgrpName) targetGroup.subgrpName = subgrpName;
    if (!targetGroup.unit) targetGroup.unit = unit;
    if (targetGroup.isUsage === undefined) targetGroup.isUsage = isUsage;

    const hasLegacySummaryOnly = !Array.isArray(targetGroup.products) && (
      Number(targetGroup.totalOB || 0) !== 0 ||
      Number(targetGroup.totalNetProd || 0) !== 0 ||
      Number(targetGroup.totalInvQty || 0) !== 0 ||
      Number(targetGroup.totalCB || 0) !== 0
    );

    if (!hasLegacySummaryOnly) {
      if (!Array.isArray(targetGroup.products)) {
        targetGroup.products = [];
      }
      const codeNum = Number(item.productCode);
      const alreadyExists = targetGroup.products.some(p => Number(p.code) === codeNum);
      if (!alreadyExists) {
        targetGroup.products.push({
          code: codeNum,
          name: item.productName,
          packSize,
          obPack: 0,
          obConverted: 0,
          prodNetPack: 0,
          prodNetConverted: 0,
          invQtyPack: 0,
          invQtyConverted: 0,
          cbPack: 0,
          cbConverted: 0
        });
      }
    }
  }

  return merged;
}

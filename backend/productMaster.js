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
  group: { type: String, required: true, default: 'Other' },
  unit: { type: String, required: true, default: 'Kg' },
  packSizeMultiplier: { type: Number, required: true, default: 1.0 }
}, { timestamps: true });

export const ProductMaster = mongoose.model('ProductMaster', ProductMasterSchema);

/**
 * Convert a human-readable group name (e.g. "Ghee Biscuit", "Skimmed Milk Powder", "SNP")
 * into a stable camelCase key for mbsProductGroups.
 */
export function toGroupKey(label) {
  const cleaned = String(label || 'Other')
    .trim()
    .replace(/[^a-zA-Z0-9\s]+/g, ' ')
    .trim();
  if (!cleaned) return 'other';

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
  const rawGroup = String(masterInfo?.group || masterInfo?.subgrpName || 'Other').trim();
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

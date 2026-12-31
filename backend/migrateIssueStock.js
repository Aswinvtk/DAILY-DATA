import dotenv from 'dotenv';
import mongoose from 'mongoose';
import connectDB from './db.js';
import DailyOperations from './model.js';
import { ProductMaster, resolveGroupMeta } from './productMaster.js';

dotenv.config();

/**
 * Idempotent migration script for the bottom Issue/Stock dashboard section:
 * 1. Backfills `showInIssueStockSection` on ProductMaster records (default false, true for SMP [165] & Condensed Milk [5107]).
 * 2. Ensures issue-section products use Kg unit (updates Condensed Milk [5107] from ltr/L to kgs/Kg).
 * 3. Backfills `totalIssue`, `issuePack`, `issueConverted`, `showInIssueStockSection`, and `unit` on existing DailyOperations docs.
 */
async function runMigration() {
  await connectDB();
  await ProductMaster.syncIndexes();

  // 1. Default missing showInIssueStockSection to false on all existing ProductMaster items
  const defaultRes = await ProductMaster.updateMany(
    { showInIssueStockSection: { $exists: false } },
    { $set: { showInIssueStockSection: false } }
  );

  // 2. Enable bottom Issue/Stock section flag and Kg unit for SMP (165) & Condensed Milk (5107)
  const targetCodes = process.argv.slice(2).map(Number).filter(Number.isFinite);
  const issueSectionCodes = targetCodes.length > 0 ? targetCodes : [165, 5107];

  const enableRes = await ProductMaster.updateMany(
    { productCode: { $in: issueSectionCodes } },
    {
      $set: {
        showInIssueStockSection: true,
        groupUnit: 'kgs',
        unit: 'Kg'
      }
    }
  );

  // Set inflow labels: 'Receipt' for SMP (165), 'Production' for Condensed Milk (5107)
  await ProductMaster.updateOne(
    { productCode: 165 },
    { $set: { issueSectionInflowLabel: 'Receipt' } }
  );
  await ProductMaster.updateOne(
    { productCode: 5107 },
    { $set: { issueSectionInflowLabel: 'Production' } }
  );

  const masterItems = await ProductMaster.find().lean();
  const groupMetaMap = new Map();
  for (const item of masterItems) {
    const meta = resolveGroupMeta(item);
    if (!meta.groupKey || meta.groupKey === 'other') continue;
    const prev = groupMetaMap.get(meta.groupKey);
    groupMetaMap.set(meta.groupKey, {
      unit: meta.unit || prev?.unit || 'Kg',
      showInIssueStockSection: Boolean(prev?.showInIssueStockSection || meta.showInIssueStockSection),
      inflowLabel: (meta.inflowLabel && meta.inflowLabel !== 'Receipt')
        ? meta.inflowLabel
        : (prev?.inflowLabel || meta.inflowLabel || 'Receipt')
    });
  }

  // 3. Backfill DailyOperations.mbsProductGroups with issue fields, flags, and updated units
  const opsDocs = await DailyOperations.find();
  let updatedOpsCount = 0;

  for (const doc of opsDocs) {
    const groups = doc.mbsProductGroups;
    if (!groups || typeof groups !== 'object') continue;

    let changed = false;
    const nextGroups = { ...groups };

    for (const [key, grp] of Object.entries(nextGroups)) {
      if (!grp || typeof grp !== 'object') continue;
      const masterMeta = groupMetaMap.get(key);
      const nextGroup = { ...grp };

      if (nextGroup.totalIssue === undefined || nextGroup.totalIssue === null) {
        nextGroup.totalIssue = nextGroup.isUsage ? Number(nextGroup.totalNetProd || 0) : 0;
        changed = true;
      }

      if (masterMeta) {
        if (Boolean(nextGroup.showInIssueStockSection) !== masterMeta.showInIssueStockSection) {
          nextGroup.showInIssueStockSection = masterMeta.showInIssueStockSection;
          changed = true;
        }
        if (masterMeta.unit && nextGroup.unit !== masterMeta.unit) {
          nextGroup.unit = masterMeta.unit;
          changed = true;
        }
        if (masterMeta.showInIssueStockSection && nextGroup.inflowLabel !== masterMeta.inflowLabel) {
          nextGroup.inflowLabel = masterMeta.inflowLabel;
          changed = true;
        }
      }

      if (Array.isArray(nextGroup.products)) {
        nextGroup.products = nextGroup.products.map((prod) => {
          const p = { ...prod };
          if (p.issuePack === undefined || p.issuePack === null) {
            p.issuePack = nextGroup.isUsage ? Number(p.prodNetPack || 0) : 0;
            changed = true;
          }
          if (p.issueConverted === undefined || p.issueConverted === null) {
            p.issueConverted = nextGroup.isUsage ? Number(p.prodNetConverted || 0) : 0;
            changed = true;
          }
          return p;
        });
      }

      nextGroups[key] = nextGroup;
    }

    if (changed) {
      await DailyOperations.updateOne(
        { _id: doc._id },
        { $set: { mbsProductGroups: nextGroups } }
      );
      updatedOpsCount += 1;
    }
  }

  console.log('Migration complete:', {
    productMasterDefaulted: defaultRes.modifiedCount,
    productMasterIssueSectionEnabled: enableRes.modifiedCount,
    issueSectionProductCodes: issueSectionCodes,
    dailyOperationsUpdated: updatedOpsCount
  });

  await mongoose.disconnect();
}

runMigration().catch(async (err) => {
  console.error('Migration failed:', err);
  await mongoose.disconnect();
  process.exit(1);
});

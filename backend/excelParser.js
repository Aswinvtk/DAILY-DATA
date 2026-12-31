import { createRequire } from 'module';
import { resolveGroupMeta } from './productMaster.js';
const require = createRequire(import.meta.url);
const XLSX = require('xlsx');

function parseNum(val) {
  if (val === null || val === undefined || val === '') return 0;
  const num = parseFloat(String(val).replace(/,/g, ''));
  return isNaN(num) ? 0 : num;
}

/**
 * Parse MBS Product Report Excel workbook using product mappings loaded strictly from the database.
 */
export function parseMBSReport(buffer, productMasterMap) {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const firstSheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });

  const productGroups = {};

  if (!rawRows || rawRows.length < 5) {
    return { productGroups, unmappedProducts: [] };
  }

  // Find header row (usually contains 'Code', 'Product', 'OB', 'Net', 'Invoiced Qty', 'CB')
  let codeColIdx = 1;
  let nameColIdx = -1;
  let obColIdx = 3;
  let prodNetColIdx = 6;
  let invQtyColIdx = 10;
  let othersColIdx = -1;
  let cbColIdx = 21;
  let headerRowIdx = -1;
  let issuedForStartCol = -1;
  let directIssuedCol = -1;

  let usedParentIssuedSpan = false;
  for (let i = 0; i < Math.min(15, rawRows.length); i++) {
    const row = rawRows[i];
    if (!row || !Array.isArray(row)) continue;
    let foundCode = false;
    let foundOB = false;
    let rowNameCol = -1;

    for (let j = 0; j < row.length; j++) {
      const cell = String(row[j] || '').toLowerCase().trim();
      if (cell === 'code' || cell === 'product code') {
        codeColIdx = j;
        foundCode = true;
      } else if (!foundOB && (cell === 'product' || cell === 'product name' || cell === 'product description' || cell === 'particulars' || cell === 'item name') && rowNameCol === -1) {
        // Match Product Name strictly before OB so 'Issued For -> Product' never overwrites it
        rowNameCol = j;
      } else if (cell === 'ob') {
        obColIdx = j;
        foundOB = true;
      } else if (cell === 'net' && j >= 4) {
        prodNetColIdx = j;
      } else if (cell.includes('invoiced') || cell === 'inv qty') {
        invQtyColIdx = j;
      } else if ((cell.includes('issued for') || cell === 'issue' || cell === 'issued' || cell === 'issued qty') && foundOB && j > obColIdx) {
        directIssuedCol = j;
      } else if (cell === 'others' && j > 10) {
        othersColIdx = j;
      } else if (cell === 'cb') {
        cbColIdx = j;
      }
    }

    if (foundCode && foundOB) {
      nameColIdx = rowNameCol >= 0 ? rowNameCol : 2;
      headerRowIdx = i;

      if (i > 0 && Array.isArray(rawRows[i - 1])) {
        const parentRow = rawRows[i - 1];
        for (let j = 0; j < parentRow.length; j++) {
          const pCell = String(parentRow[j] || '').toLowerCase().trim();
          if (pCell.includes('issued for')) {
            issuedForStartCol = j;
            usedParentIssuedSpan = true;
            break;
          }
        }
      }
      if (issuedForStartCol === -1 && directIssuedCol >= 0) {
        issuedForStartCol = directIssuedCol;
      }
      if (issuedForStartCol === -1) {
        const issuedSubHeaders = new Set(['product', 'rc', 'packing', 'melting', 'butter', 'drained', 'reprocessed']);
        for (let j = invQtyColIdx + 1; j < cbColIdx; j++) {
          const c = String(row[j] || '').toLowerCase().trim();
          if (issuedSubHeaders.has(c)) {
            issuedForStartCol = j;
            break;
          }
        }
      }
      break;
    }
  }

  if (nameColIdx === -1) nameColIdx = 2;
  if (issuedForStartCol === -1) issuedForStartCol = 13;
  const issuedForEndCol = othersColIdx > issuedForStartCol
    ? othersColIdx - 1
    : (!usedParentIssuedSpan && directIssuedCol >= 0)
      ? directIssuedCol
      : Math.max(issuedForStartCol, cbColIdx - 1);

  const startRow = headerRowIdx >= 0 ? headerRowIdx + 1 : 5;
  const unmappedProducts = [];

  for (let i = startRow; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (!row || row.length <= codeColIdx) continue;

    const rawCode = row[codeColIdx];
    if (rawCode === undefined || rawCode === null || rawCode === '') continue;

    const pCode = Number(rawCode);
    if (isNaN(pCode)) continue;

    const pName = String(row[nameColIdx] || '').trim();
    const obPack = parseNum(row[obColIdx]);
    const prodNetPack = parseNum(row[prodNetColIdx]);
    const invQtyPack = parseNum(row[invQtyColIdx]);
    const rawCbVal = cbColIdx < row.length ? row[cbColIdx] : '';
    const rawCbStr = rawCbVal === null || rawCbVal === undefined ? '' : String(rawCbVal).replace(/,/g, '').trim();
    const hasExplicitCb = rawCbStr !== '' && !isNaN(Number(rawCbStr));
    const cbPack = parseNum(rawCbVal);

    let issuedForPack = 0;
    for (let c = issuedForStartCol; c <= issuedForEndCol && c < row.length; c++) {
      issuedForPack += parseNum(row[c]);
    }

    const masterInfo = productMasterMap.get(pCode);
    if (masterInfo) {
      const rawGroupVal = Number(masterInfo.groupValue);
      const rawPackMult = Number(masterInfo.packSizeMultiplier);
      const multiplier = (masterInfo.groupValue !== undefined && masterInfo.groupValue !== null && rawGroupVal > 0)
        ? rawGroupVal
        : (rawPackMult > 0 ? rawPackMult : 1.0);

      const { groupKey, groupName, subgrpName, unit, isUsage, showInIssueStockSection, inflowLabel } = resolveGroupMeta(masterInfo);
      if (!groupKey || groupKey === 'other') {
        unmappedProducts.push({ code: pCode, name: pName || masterInfo.productName, ob: obPack, prodNet: prodNetPack, invQty: invQtyPack, cb: cbPack });
        continue;
      }

      if (!productGroups[groupKey]) {
        productGroups[groupKey] = {
          totalOB: 0,
          totalNetProd: 0,
          totalIssue: 0,
          totalInvQty: 0,
          totalCB: 0,
          unit,
          groupName,
          subgrpName,
          isUsage,
          showInIssueStockSection,
          inflowLabel,
          products: []
        };
      }

      // Issue-section products keep Receipt in prodNetPack and store "Issued For" in issuePack;
      // CB uses Excel Closing Balance when present, else OB + Receipt - Issue.
      const effectiveProdNetPack = showInIssueStockSection
        ? prodNetPack
        : (isUsage ? issuedForPack : prodNetPack);
      const effectiveIssuePack = issuedForPack;
      const effectiveCbPack = showInIssueStockSection && !hasExplicitCb
        ? (obPack + effectiveProdNetPack - effectiveIssuePack)
        : cbPack;

      const obConverted = obPack * multiplier;
      const prodNetConverted = effectiveProdNetPack * multiplier;
      const issueConverted = effectiveIssuePack * multiplier;
      const invQtyConverted = invQtyPack * multiplier;
      const cbConverted = effectiveCbPack * multiplier;

      const validExcelName = (pName && isNaN(Number(pName))) ? pName : '';
      const targetGroup = productGroups[groupKey];
      targetGroup.showInIssueStockSection = Boolean(targetGroup.showInIssueStockSection || showInIssueStockSection);
      if (inflowLabel && inflowLabel !== 'Receipt') {
        targetGroup.inflowLabel = inflowLabel;
      } else if (!targetGroup.inflowLabel) {
        targetGroup.inflowLabel = inflowLabel;
      }

      targetGroup.totalOB += obConverted;
      targetGroup.totalNetProd += prodNetConverted;
      targetGroup.totalIssue += issueConverted;
      targetGroup.totalInvQty += invQtyConverted;
      targetGroup.totalCB += cbConverted;

      targetGroup.products.push({
        code: pCode,
        name: validExcelName || masterInfo.productName,
        packSize: multiplier,
        obPack,
        obConverted,
        prodNetPack: effectiveProdNetPack,
        prodNetConverted,
        issuePack: effectiveIssuePack,
        issueConverted,
        invQtyPack,
        invQtyConverted,
        cbPack: effectiveCbPack,
        cbConverted
      });
    } else {
      unmappedProducts.push({ code: pCode, name: pName, ob: obPack, prodNet: prodNetPack, invQty: invQtyPack, cb: cbPack });
    }
  }

  for (const groupKey of Object.keys(productGroups)) {
    const g = productGroups[groupKey];
    g.totalOB = Number(g.totalOB.toFixed(2));
    g.totalNetProd = Number(g.totalNetProd.toFixed(2));
    g.totalIssue = Number((g.totalIssue || 0).toFixed(2));
    g.totalInvQty = Number(g.totalInvQty.toFixed(2));
    g.totalCB = Number(g.totalCB.toFixed(2));
    for (const p of g.products) {
      p.obConverted = Number(p.obConverted.toFixed(2));
      p.prodNetConverted = Number(p.prodNetConverted.toFixed(2));
      p.issueConverted = Number((p.issueConverted || 0).toFixed(2));
      p.invQtyConverted = Number(p.invQtyConverted.toFixed(2));
      p.cbConverted = Number(p.cbConverted.toFixed(2));
    }
  }

  return { productGroups, unmappedProducts };
}

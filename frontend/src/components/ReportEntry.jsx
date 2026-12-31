import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  ArrowLeft, Upload, AlertTriangle, RefreshCw, Save, Check,
  Plus, Trash2, Settings, Database, Layers
} from 'lucide-react';
import { API_ORIGIN } from '../apiConfig';

const ReportEntry = ({ selectedDate, onBackToDashboard, onSave, fetchReportData, initialShowMasterModal, onCloseMasterModal, theme }) => {
  const [reportDate, setReportDate] = useState(selectedDate);
  const [reportStatus, setReportStatus] = useState('Draft');
  const [lastUpdatedTime, setLastUpdatedTime] = useState('N/A');

  // Manual Milk Collection state
  const [wydCol, setWydCol] = useState(0);
  const [mdyCol, setMdyCol] = useState(0);
  const [outsidePurchases, setOutsidePurchases] = useState([{ sourceUnit: '', quantity: 0 }]);
  const [stockOuts, setStockOuts] = useState([]);
  const [milkClosingStock, setMilkClosingStock] = useState(0);

  // MBS Product Groups state (parsed from Excel or fetched from DB)
  const [mbsProductGroups, setMbsProductGroups] = useState(null);

  // Excel extraction state
  const [isDragging, setIsDragging] = useState(false);
  const [uploadProgress, setUploadProgress] = useState([]);
  const [isExtracting, setIsExtracting] = useState(false);
  const [excelInfo, setExcelInfo] = useState(null);
  const [showConfirmSubmit, setShowConfirmSubmit] = useState(false);
  const [auditLog, setAuditLog] = useState(null);

  // Subgroup Product Master Mapping Editor state
  const [showMasterModal, setShowMasterModal] = useState(initialShowMasterModal || false);
  const [productMasterList, setProductMasterList] = useState([]);
  const [editingItem, setEditingItem] = useState(null);
  const [subgrpFilter, setSubgrpFilter] = useState('ALL');
  const [searchMasterQuery, setSearchMasterQuery] = useState('');
  const [masterFormError, setMasterFormError] = useState('');
  const [isAddingProduct, setIsAddingProduct] = useState(false);
  const [useCustomSubgroup, setUseCustomSubgroup] = useState(false);
  const [newProduct, setNewProduct] = useState({
    productCode: '',
    productName: '',
    subgrpCode: '',
    subgrpName: '',
    maingrpCode: 2,
    maingrpName: 'Products',
    group: '',
    shortName: '',
    groupUnit: 'kgs',
    groupNos: 1,
    baseVal: 1,
    groupValue: 1,
    autoCalculateSku: false,
    showInIssueStockSection: false,
    issueSectionInflowLabel: 'Receipt'
  });

  useEffect(() => {
    if (initialShowMasterModal !== undefined) {
      setShowMasterModal(initialShowMasterModal);
    }
  }, [initialShowMasterModal]);

  const handleCloseMasterModal = () => {
    setShowMasterModal(false);
    if (onCloseMasterModal) onCloseMasterModal();
  };

  const fileInputRef = useRef(null);
  const excelJustExtracted = useRef(false);

  const apiBase = API_ORIGIN;

  // Derive unique subgroups dynamically from the DB-loaded product master list
  const dynamicSubgroups = useMemo(() => {
    const map = new Map();
    for (const item of productMasterList) {
      const code = Number(item.subgrpCode);
      if (!Number.isFinite(code)) continue;
      if (!map.has(code)) {
        map.set(code, {
          code,
          name: item.subgrpName || `Subgroup ${code}`,
          maingrpCode: Number(item.maingrpCode) || 2,
          maingrpName: item.maingrpName || 'Products',
          defaultUnit: item.groupUnit || 'kgs',
          group: item.group || item.subgrpName || ''
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.code - b.code);
  }, [productMasterList]);

  // Convert group label to camelCase key matching backend/productMaster.js
  const toGroupKey = (label) => {
    const cleaned = String(label || '').trim().replace(/[^a-zA-Z0-9\s]+/g, ' ').trim();
    if (!cleaned) return '';
    return cleaned
      .split(/\s+/)
      .map((w, idx) => (idx === 0 ? w.toLowerCase() : w.toLowerCase().charAt(0).toUpperCase() + w.slice(1)))
      .join('');
  };

  // Fetch Product Master Mappings
  const fetchProductMaster = async () => {
    try {
      const res = await fetch(`${apiBase}/api/product-master`);
      if (res.ok) {
        const data = await res.json();
        setProductMasterList(data);
      }
    } catch (err) {
      console.error('Error fetching Product Master:', err);
    }
  };

  useEffect(() => {
    fetchProductMaster();
  }, []);

  // Load existing report data when date changes
  const loadExistingReport = async (dateStr) => {
    if (excelJustExtracted.current) {
      excelJustExtracted.current = false;
      return;
    }
    const data = await fetchReportData(dateStr);
    if (data) {
      setReportStatus(data.status || 'Draft');
      setLastUpdatedTime(data.updatedDate ? new Date(data.updatedDate).toLocaleTimeString() : 'N/A');

      // Milk Collection details
      const colDetails = data.milkCollectionDetails || {};
      setWydCol(colDetails.wyd || data.collectionData?.wyd || 0);
      setMdyCol(colDetails.mdy || data.collectionData?.mvd || 0);
      setOutsidePurchases(Array.isArray(colDetails.outsidePurchases) && colDetails.outsidePurchases.length > 0
        ? colDetails.outsidePurchases
        : (data.purchase?.quantity > 0 ? [{ sourceUnit: data.purchase.unitName || 'Outside Unit', quantity: data.purchase.quantity }] : [{ sourceUnit: '', quantity: 0 }]));
      setStockOuts(Array.isArray(colDetails.stockOuts) ? colDetails.stockOuts : []);
      setMilkClosingStock(data.milkClosingStock || 0);

      // MBS Product Groups: show Load Template when date has no data or no populated groups yet
      const incomingGroups = Object.fromEntries(
        Object.entries(data.mbsProductGroups || {}).filter(
          ([k, g]) => g && k !== 'other' && String(g.groupName || '').trim().toLowerCase() !== 'other'
        )
      );
      const hasPopulatedGroups = data.status !== 'No Data' && Object.values(incomingGroups).some(g =>
        g && ((Array.isArray(g.products) && g.products.length > 0) ||
          Number(g.totalOB || 0) !== 0 ||
          Number(g.totalNetProd || 0) !== 0 ||
          Number(g.totalIssue || 0) !== 0 ||
          Number(g.totalInvQty || 0) !== 0 ||
          Number(g.totalCB || 0) !== 0)
      );

      if (hasPopulatedGroups) {
        setMbsProductGroups(mergeMasterProductsIntoGroups(incomingGroups, productMasterList));
      } else {
        setMbsProductGroups(null);
      }

      setExcelInfo(data.excelFileName ? {
        name: data.excelFileName,
        uploadedBy: data.uploadedBy || 'Admin',
        uploadedAt: data.uploadedAt ? new Date(data.uploadedAt).toLocaleTimeString() : 'N/A'
      } : null);

      setAuditLog({
        createdBy: data.createdBy || 'Admin',
        createdDate: data.createdDate || data.createdAt,
        updatedBy: data.updatedBy,
        updatedDate: data.updatedDate,
        numberOfUpdates: data.numberOfUpdates || 0
      });
    }
  };

  useEffect(() => {
    if (selectedDate && selectedDate !== reportDate) {
      setReportDate(selectedDate);
    }
  }, [selectedDate]);

  useEffect(() => {
    loadExistingReport(reportDate);
  }, [reportDate]);

  // Keep open Data Entry product groups synced whenever Product Master mappings change
  useEffect(() => {
    if (Array.isArray(productMasterList) && productMasterList.length > 0) {
      setMbsProductGroups(prev => (prev ? mergeMasterProductsIntoGroups(prev, productMasterList) : prev));
    }
  }, [productMasterList]);

  const getTodayDateStr = () => new Date().toISOString().split('T')[0];

  // Helper calculation for total milk collection
  const calcOutsideTotal = () => outsidePurchases.reduce((s, item) => s + (Number(item.quantity) || 0), 0);
  const calcTotalCollection = () => Number((Number(wydCol) + Number(mdyCol)).toFixed(2));

  // Dynamic row additions for Outside Purchases & Stock Outs
  const addOutsidePurchaseRow = () => setOutsidePurchases([...outsidePurchases, { sourceUnit: '', quantity: 0 }]);
  const removeOutsidePurchaseRow = (index) => setOutsidePurchases(outsidePurchases.filter((_, i) => i !== index));
  const updateOutsidePurchase = (index, field, value) => {
    const updated = [...outsidePurchases];
    updated[index][field] = field === 'quantity' ? Number(value) || 0 : value;
    setOutsidePurchases(updated);
  };

  // Merge DB-loaded product master items into existing mbsProductGroups without losing entered values
  const mergeMasterProductsIntoGroups = (existingGroups, masterList) => {
    const result = {};
    const groupSectionFlags = new Map();
    const groupInflowLabels = new Map();

    if (Array.isArray(masterList)) {
      masterList.forEach(item => {
        const rawGroup = String(item.group || item.subgrpName || '').trim();
        const key = toGroupKey(rawGroup);
        if (!key || key === 'other') return;
        if (item.showInIssueStockSection) {
          groupSectionFlags.set(key, true);
          const lbl = String(item.issueSectionInflowLabel || '').trim() || 'Receipt';
          if (!groupInflowLabels.has(key) || lbl !== 'Receipt') {
            groupInflowLabels.set(key, lbl);
          }
        } else if (!groupSectionFlags.has(key)) {
          groupSectionFlags.set(key, false);
        }
      });
    }

    for (const [k, grp] of Object.entries(existingGroups || {})) {
      if (!grp || k === 'other' || String(grp.groupName || '').trim().toLowerCase() === 'other') {
        continue;
      }
      result[k] = {
        ...grp,
        totalIssue: grp.totalIssue !== undefined ? grp.totalIssue : 0,
        showInIssueStockSection: groupSectionFlags.has(k)
          ? groupSectionFlags.get(k)
          : Boolean(grp.showInIssueStockSection),
        inflowLabel: groupInflowLabels.get(k) || grp.inflowLabel || 'Receipt',
        products: Array.isArray(grp.products)
          ? grp.products.map(p => ({
              ...p,
              issuePack: p.issuePack !== undefined ? p.issuePack : 0,
              issueConverted: p.issueConverted !== undefined ? p.issueConverted : 0
            }))
          : undefined
      };
    }

    if (Array.isArray(masterList)) {
      masterList.forEach(item => {
        const rawGroup = String(item.group || item.subgrpName || '').trim();
        const key = toGroupKey(rawGroup);
        if (!key || key === 'other') return;
        const subName = String(item.subgrpName || '').trim();
        const unit = item.unit || (String(item.groupUnit || '').toLowerCase() === 'ltr' ? 'L' : 'Kg');
        const isUsage = subName.toLowerCase() === 'surplus';
        const showInIssueStockSection = Boolean(item.showInIssueStockSection);
        const inflowLabel = String(item.issueSectionInflowLabel || '').trim() || 'Receipt';

        if (!result[key]) {
          result[key] = {
            totalOB: 0,
            totalNetProd: 0,
            totalIssue: 0,
            totalInvQty: 0,
            totalCB: 0,
            unit,
            groupName: rawGroup,
            subgrpName: subName,
            isUsage,
            showInIssueStockSection,
            inflowLabel,
            products: []
          };
        }

        const targetGroup = result[key];
        if (!targetGroup.groupName) targetGroup.groupName = rawGroup;
        if (!targetGroup.subgrpName && subName) targetGroup.subgrpName = subName;
        if (unit) targetGroup.unit = unit;
        if (targetGroup.isUsage === undefined) targetGroup.isUsage = isUsage;
        if (targetGroup.totalIssue === undefined) targetGroup.totalIssue = 0;
        targetGroup.showInIssueStockSection = Boolean(targetGroup.showInIssueStockSection || showInIssueStockSection);
        if (groupInflowLabels.has(key)) {
          targetGroup.inflowLabel = groupInflowLabels.get(key);
        } else if (!targetGroup.inflowLabel) {
          targetGroup.inflowLabel = inflowLabel;
        }

        const hasLegacySummaryOnly = !Array.isArray(targetGroup.products) && (
          Number(targetGroup.totalOB || 0) !== 0 ||
          Number(targetGroup.totalNetProd || 0) !== 0 ||
          Number(targetGroup.totalIssue || 0) !== 0 ||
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
            const factor = (item.groupValue !== undefined && item.groupValue !== null)
              ? Number(item.groupValue)
              : (Number(item.packSizeMultiplier) || 1.0);

            targetGroup.products.push({
              code: codeNum,
              name: item.productName,
              packSize: factor,
              obPack: 0,
              obConverted: 0,
              prodNetPack: 0,
              prodNetConverted: 0,
              issuePack: 0,
              issueConverted: 0,
              invQtyPack: 0,
              invQtyConverted: 0,
              cbPack: 0,
              cbConverted: 0
            });
          }
        }
      });
    }
    return result;
  };

  // Build editable product groups dynamically from DB-loaded product master list
  const buildDefaultProductGroups = (masterList) => mergeMasterProductsIntoGroups({}, masterList);

  // Field change handler for product varieties in Automatically Fetched Data section
  const handleProductFieldChange = (groupKey, productIndex, field, value) => {
    setMbsProductGroups(prev => {
      if (!prev) return prev;
      const copy = JSON.parse(JSON.stringify(prev));
      const group = copy[groupKey];
      if (!group || !group.products || !group.products[productIndex]) return prev;

      const prod = group.products[productIndex];
      const numVal = Number(value) || 0;

      if (field === 'obPack') prod.obPack = numVal;
      else if (field === 'prodNetPack') prod.prodNetPack = numVal;
      else if (field === 'issuePack') prod.issuePack = numVal;
      else if (field === 'invQtyPack') prod.invQtyPack = numVal;
      else if (field === 'cbPack') prod.cbPack = numVal;
      else if (field === 'packSize') prod.packSize = Number(value) || 0;

      // Recalculate CB = OB + Receipt - Issue when editing OB/Receipt/Issue/packSize on bottom-stock products
      if (group.showInIssueStockSection && field !== 'cbPack') {
        prod.cbPack = Number(((Number(prod.obPack) || 0) + (Number(prod.prodNetPack) || 0) - (Number(prod.issuePack) || 0)).toFixed(2));
      }

      // Recalculate converted values for this product (SKU x Qty)
      const factor = (prod.packSize !== undefined && prod.packSize !== null) ? Number(prod.packSize) : 1.0;
      prod.obConverted = Number(((Number(prod.obPack) || 0) * factor).toFixed(2));
      prod.prodNetConverted = Number(((Number(prod.prodNetPack) || 0) * factor).toFixed(2));
      prod.issueConverted = Number(((Number(prod.issuePack) || 0) * factor).toFixed(2));
      prod.invQtyConverted = Number(((Number(prod.invQtyPack) || 0) * factor).toFixed(2));
      prod.cbConverted = Number(((Number(prod.cbPack) || 0) * factor).toFixed(2));

      // Recalculate group totals from unrounded products to prevent rounding drift
      let totOB = 0, totNetProd = 0, totIssue = 0, totInvQty = 0, totCB = 0;
      group.products.forEach(p => {
        const pFactor = (p.packSize !== undefined && p.packSize !== null) ? Number(p.packSize) : 1.0;
        totOB += (p.obPack !== undefined ? (Number(p.obPack) || 0) * pFactor : (Number(p.obConverted) || 0));
        totNetProd += (p.prodNetPack !== undefined ? (Number(p.prodNetPack) || 0) * pFactor : (Number(p.prodNetConverted) || 0));
        totIssue += (p.issuePack !== undefined ? (Number(p.issuePack) || 0) * pFactor : (Number(p.issueConverted) || 0));
        totInvQty += (p.invQtyPack !== undefined ? (Number(p.invQtyPack) || 0) * pFactor : (Number(p.invQtyConverted) || 0));
        totCB += (p.cbPack !== undefined ? (Number(p.cbPack) || 0) * pFactor : (Number(p.cbConverted) || 0));
      });

      group.totalOB = Number(totOB.toFixed(2));
      group.totalNetProd = Number(totNetProd.toFixed(2));
      group.totalIssue = Number(totIssue.toFixed(2));
      group.totalInvQty = Number(totInvQty.toFixed(2));
      group.totalCB = Number(totCB.toFixed(2));

      return copy;
    });
  };

  const addStockOutRow = () => setStockOuts([...stockOuts, { destinationUnit: '', quantity: 0 }]);
  const removeStockOutRow = (index) => setStockOuts(stockOuts.filter((_, i) => i !== index));
  const updateStockOut = (index, field, value) => {
    const updated = [...stockOuts];
    updated[index][field] = field === 'quantity' ? Number(value) || 0 : value;
    setStockOuts(updated);
  };

  // Drag & drop handlers for Excel upload
  const handleDragOver = (e) => { e.preventDefault(); setIsDragging(true); };
  const handleDragLeave = () => { setIsDragging(false); };
  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files.length > 0) processFile(e.dataTransfer.files[0]);
  };

  // Process uploaded MBS Excel file
  const processFile = (file) => {
    const fileName = (file.name || '').toLowerCase();
    if (!fileName.endsWith('.xlsx') && !fileName.endsWith('.xls')) {
      alert('Only Excel files (.xlsx or .xls) are supported!');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      alert('Maximum file size is 10 MB!');
      return;
    }

    setExcelInfo({
      name: file.name,
      uploadedBy: 'Admin',
      uploadedAt: new Date().toLocaleTimeString()
    });

    setIsExtracting(true);
    setUploadProgress([
      '📤 Uploading MBS Product report to server...',
      '🔑 Matching rows by Product Code...',
      '⚖️ Applying SKU Pack Size unit conversion (L / Kg)...'
    ]);

    const formData = new FormData();
    formData.append('file', file);
    formData.append('date', reportDate);

    excelJustExtracted.current = true;

    fetch(`${apiBase}/api/parse-excel`, {
      method: 'POST',
      body: formData
    })
      .then(res => res.json())
      .then(result => {
        setIsExtracting(false);
        if (result.success && result.data) {
          const d = result.data;
          const mergedGroups = mergeMasterProductsIntoGroups(d.mbsProductGroups, productMasterList);
          setMbsProductGroups(mergedGroups);
          const groupCount = Object.keys(mergedGroups || {}).length;
          setUploadProgress([
            '✅ MBS Product Report processed successfully!',
            `✅ Consolidated ${groupCount} Product Group(s) from database mappings.`,
            '✅ Individual product variety sales mapped accurately.'
          ]);
        } else {
          setUploadProgress(['⚠️ Extraction completed with missing data. Verify values manually.']);
        }
        excelJustExtracted.current = false;
      })
      .catch(err => {
        console.error('Excel parse error:', err);
        setIsExtracting(false);
        setUploadProgress(['❌ Parsing failed. Check backend log or enter data manually.']);
        excelJustExtracted.current = false;
      });
  };

  // Build Payload to Save
  const collectPayload = (status) => ({
    date: reportDate,
    status,
    milkCollectionDetails: {
      wyd: Number(wydCol) || 0,
      mdy: Number(mdyCol) || 0,
      outsidePurchases,
      stockOuts,
      totalCollection: calcTotalCollection()
    },
    totalCollection: calcTotalCollection(),
    milkClosingStock: Number(milkClosingStock) || 0,
    mbsProductGroups,
    excelFileName: excelInfo ? excelInfo.name : ''
  });

  const handleSaveDraft = async () => {
    try {
      const payload = collectPayload('Draft');
      if (onSave) {
        await onSave(payload);
      }
      alert('Report saved as DRAFT. Viewer Dashboard has been updated.');
      if (onBackToDashboard) {
        onBackToDashboard(payload.date);
      }
    } catch (err) {
      console.error('Error saving draft:', err);
      alert('Failed to save draft. Please check connection.');
    }
  };

  const handleSubmitClick = () => setShowConfirmSubmit(true);

  const handleConfirmSubmit = async () => {
    setShowConfirmSubmit(false);
    try {
      const payload = collectPayload('Submitted');
      if (onSave) {
        await onSave(payload);
      }
      alert('Report successfully submitted! Viewer Dashboard has been updated.');
      if (onBackToDashboard) {
        onBackToDashboard(payload.date);
      }
    } catch (err) {
      console.error('Error submitting report:', err);
      alert('Failed to submit report. Please check connection.');
    }
  };

      // Conversion rule calculator:
      // - Ghee (subgrp 5): sku = sku * 0.9
      // - Curd (subgrp 2): sku = sku * 1.03 (for liter items)
      const calculateGroupValueFrontend = (subgrpCode, _productCode, baseVal, groupUnit) => {
        const val = Number(baseVal) || 0;
        const sCode = Number(subgrpCode);
        const unit = (groupUnit || '').toLowerCase();

        if (sCode === 5) {
          return Number((val * 0.9).toFixed(4));
        }
        if (sCode === 2) {
          if (unit === 'ltr' || unit === 'l') {
            return Number((val * 1.03).toFixed(4));
          }
          return val;
        }
        return val;
      };

      const openAddProductForm = () => {
        setMasterFormError('');
        setEditingItem(null);
        const firstSg = dynamicSubgroups[0];
        setUseCustomSubgroup(!firstSg);
        setNewProduct({
          productCode: '',
          productName: '',
          subgrpCode: firstSg ? firstSg.code : '',
          subgrpName: firstSg ? firstSg.name : '',
          maingrpCode: firstSg ? firstSg.maingrpCode : 2,
          maingrpName: firstSg ? firstSg.maingrpName : 'Products',
          group: firstSg ? firstSg.group : '',
          shortName: '',
          groupUnit: firstSg ? firstSg.defaultUnit : 'kgs',
          groupNos: 1,
          baseVal: 1,
          groupValue: 1,
          autoCalculateSku: false,
          showInIssueStockSection: false,
          issueSectionInflowLabel: 'Receipt'
        });
        setIsAddingProduct(true);
      };

      // Product Master save / add / delete handlers
      const handleCreateMasterItem = async (e) => {
        e.preventDefault();
        setMasterFormError('');
        const codeNum = Number(newProduct.productCode);

        if (newProduct.productCode === '' || !Number.isFinite(codeNum) || !newProduct.productName.trim()) {
          setMasterFormError('Valid numeric Product Code and Product Name are required.');
          return;
        }

        const dup = productMasterList.find(p => Number(p.productCode) === codeNum);
        if (dup) {
          const msg = `Product Code ${codeNum} already exists (${dup.productName}). Duplicate product codes are not allowed.`;
          setMasterFormError(msg);
          return;
        }

        const subCode = Number(newProduct.subgrpCode) || 1;
        const resolvedSubName = (newProduct.subgrpName || '').trim() || `Subgroup ${subCode}`;
        const baseVal = Number(newProduct.baseVal !== undefined ? newProduct.baseVal : newProduct.groupValue);
        const calculatedValue = newProduct.autoCalculateSku
          ? calculateGroupValueFrontend(subCode, codeNum, baseVal, newProduct.groupUnit)
          : Number(newProduct.groupValue);

        const resolvedGroup = (newProduct.group || resolvedSubName).trim();
        if (!resolvedGroup || resolvedGroup.toLowerCase() === 'other') {
          setMasterFormError('Please enter a valid Dashboard Group name ("Other" is not allowed).');
          return;
        }

        const payload = {
          productCode: codeNum,
          productName: newProduct.productName.trim(),
          subgrpCode: subCode,
          subgrpName: resolvedSubName,
          maingrpCode: Number(newProduct.maingrpCode) || 2,
          maingrpName: (newProduct.maingrpName || 'Products').trim(),
          shortName: (newProduct.shortName || '').trim(),
          groupUnit: newProduct.groupUnit || 'kgs',
          groupNos: Number(newProduct.groupNos) || 1,
          groupValue: calculatedValue,
          packSizeMultiplier: calculatedValue,
          group: resolvedGroup,
          unit: (newProduct.groupUnit === 'ltr' || newProduct.groupUnit === 'l') ? 'L' : 'Kg',
          showInIssueStockSection: Boolean(newProduct.showInIssueStockSection),
          issueSectionInflowLabel: newProduct.showInIssueStockSection ? (newProduct.issueSectionInflowLabel || 'Receipt') : ''
        };

        try {
          const res = await fetch(`${apiBase}/api/product-master`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await res.json();
          if (res.ok) {
            setMasterFormError('');
            setIsAddingProduct(false);
            await fetchProductMaster();
          } else {
            setMasterFormError(data.error || 'Failed to save product master item.');
          }
        } catch (err) {
          console.error('Error creating master item:', err);
          setMasterFormError('Network error while saving product.');
        }
      };

      const handleSaveMasterItem = async (e) => {
        e.preventDefault();
        setMasterFormError('');
        if (!editingItem || !editingItem.productCode || !editingItem.productName) return;

        const origCode = Number(editingItem.originalProductCode ?? editingItem.productCode);
        const codeNum = Number(editingItem.productCode);
        if (!Number.isFinite(codeNum)) {
          setMasterFormError('Valid numeric Product Code is required.');
          return;
        }
        if (codeNum !== origCode) {
          const dup = productMasterList.find(p => Number(p.productCode) === codeNum);
          if (dup) {
            setMasterFormError(`Product Code ${codeNum} already exists (${dup.productName}). Duplicate product codes are not allowed.`);
            return;
          }
        }
        const subCode = Number(editingItem.subgrpCode) || 1;
        const baseVal = Number(editingItem.baseVal !== undefined ? editingItem.baseVal : editingItem.groupValue);

        let calcVal = Number(editingItem.groupValue);
        if (editingItem.autoCalculateSku) {
          calcVal = calculateGroupValueFrontend(subCode, codeNum, baseVal, editingItem.groupUnit);
        }

        const resolvedSubName = (editingItem.subgrpName || '').trim() || `Subgroup ${subCode}`;
        const resolvedGroup = (editingItem.group || resolvedSubName).trim();
        if (!resolvedGroup || resolvedGroup.toLowerCase() === 'other') {
          setMasterFormError('Please enter a valid Dashboard Group name ("Other" is not allowed).');
          return;
        }

        const payload = {
          ...editingItem,
          productCode: codeNum,
          subgrpCode: subCode,
          subgrpName: resolvedSubName,
          maingrpCode: Number(editingItem.maingrpCode) || 2,
          groupNos: Number(editingItem.groupNos) || 1,
          groupValue: calcVal,
          packSizeMultiplier: calcVal,
          group: resolvedGroup,
          unit: (editingItem.groupUnit === 'ltr' || editingItem.groupUnit === 'l') ? 'L' : 'Kg',
          showInIssueStockSection: Boolean(editingItem.showInIssueStockSection),
          issueSectionInflowLabel: editingItem.showInIssueStockSection ? (editingItem.issueSectionInflowLabel || 'Receipt') : ''
        };

        try {
          const res = await fetch(`${apiBase}/api/product-master/${origCode}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await res.json();
          if (res.ok) {
            setMasterFormError('');
            setEditingItem(null);
            await fetchProductMaster();
          } else {
            setMasterFormError(data.error || 'Failed to update product master item.');
          }
        } catch (err) {
          console.error('Failed to save master item:', err);
          setMasterFormError('Network error while updating product.');
        }
      };

      const handleDeleteMasterItem = async (code) => {
        if (!window.confirm(`Are you sure you want to delete Product Code ${code}?`)) return;
        try {
          const res = await fetch(`${apiBase}/api/product-master/${code}`, { method: 'DELETE' });
          if (res.ok) {
            fetchProductMaster();
          }
        } catch (err) {
          console.error('Failed to delete master item:', err);
        }
      };

      // Theme-aware style tokens — aligned with modern dashboard palette
      const isDark = theme ? theme === 'dark' : document.documentElement.getAttribute('data-theme') === 'dark';
      const t = {
        cardBg: isDark ? '#0e172e' : '#ffffff',
        cardBorder: isDark ? 'rgba(255, 255, 255, 0.08)' : '#e2e8f0',
        inputBg: isDark ? '#070d19' : '#ffffff',
        inputBorder: isDark ? 'rgba(255, 255, 255, 0.15)' : '#cbd5e1',
        inputText: isDark ? '#f8fafc' : '#0f172a',
        labelText: isDark ? '#94a3b8' : '#64748b',
        headerText: isDark ? '#f8fafc' : '#0f172a',
        mutedText: isDark ? '#94a3b8' : '#64748b',
        tableRowBg: isDark ? '#0e172e' : '#ffffff',
        tableBorder: isDark ? 'rgba(255, 255, 255, 0.08)' : '#e2e8f0',
        numValue: isDark ? '#f8fafc' : '#0f172a',
        numSubtle: isDark ? '#cbd5e1' : '#334155',
        infoText: isDark ? '#38bdf8' : '#1d4ed8',
        brownText: isDark ? '#f59e0b' : '#b45309',
        dangerText: isDark ? '#f87171' : '#dc2626',
        cautionText: isDark ? '#f59e0b' : '#b45309',
        sectionHeaderBg: isDark ? '#0b1120' : '#f8fafc',
        pillBg: isDark ? '#17233f' : '#f1f5f9',
        pillText: isDark ? '#cbd5e1' : '#334155',
        btnPrimaryBg: isDark ? '#1d4ed8' : '#1d4ed8',
        btnPrimaryText: '#ffffff',
      };

      return (
        <div className="report-entry-page container-fluid" style={{ height: 'calc(100vh - 65px)', display: 'flex', flexDirection: 'column', overflow: 'hidden', padding: '0.75rem 1rem' }}>

          {/* Main Data Entry Sections — Single Screen Screenshot Layout */}
          <div className="row g-2 flex-grow-1" style={{ minHeight: 0, overflow: 'hidden' }}>

            {/* LEFT COLUMN: TOP CONTROLS + MILK COLLECTION + ACTION BUTTONS */}
            <div className="col-lg-4 col-md-5 d-flex flex-column" style={{ height: '100%', minHeight: 0 }}>

              {/* Row 1: Product Master Button & Filename Status Badge */}
              <div className="d-flex align-items-center justify-content-between mb-2 flex-shrink-0">
                <button
                  className="btn btn-sm py-1 px-2 d-flex align-items-center gap-1 fw-bold"
                  onClick={() => setShowMasterModal(true)}
                  style={{ fontSize: '0.75rem', background: 'transparent', border: `1px solid ${t.cardBorder}`, color: t.headerText }}
                >
                  <Settings size={14} /> Product Master Mappings
                </button>

                {excelInfo ? (
                  <span className="text-truncate py-1 px-2 font-monospace rounded-2 fw-bold" style={{ maxWidth: '180px', fontSize: '0.68rem', background: t.pillBg, color: t.pillText, border: `1px solid ${t.cardBorder}` }} title={excelInfo.name}>
                    📄 {excelInfo.name}
                  </span>
                ) : (
                  <span className={`badge px-2 py-1 fw-bold text-uppercase`} style={{ fontSize: '0.7rem', background: reportStatus === 'Submitted' ? 'var(--status-ok-bg)' : reportStatus === 'Updated' ? 'var(--sale-bg)' : 'var(--status-draft-bg)', color: reportStatus === 'Submitted' ? 'var(--status-ok-text)' : reportStatus === 'Updated' ? 'var(--sale-label)' : 'var(--status-draft-text)' }}>
                    STATUS: {reportStatus}
                  </span>
                )}
              </div>

              {/* Row 2: Back Button & Operations Date Picker (Expanded height & padding) */}
              <div className="rounded-3 p-2 px-3 mb-2 flex-shrink-0 shadow-sm" style={{ background: t.sectionHeaderBg, border: `1px solid ${t.cardBorder}` }}>
                <div className="d-flex align-items-center justify-content-between gap-2 py-1">
                  <button type="button" onClick={() => onBackToDashboard && onBackToDashboard(reportDate)} className="btn btn-sm px-3 py-1 d-flex align-items-center gap-1 fw-bold" style={{ fontSize: '0.8rem', background: 'transparent', border: `1px solid ${t.cardBorder}`, color: t.headerText }}>
                    <ArrowLeft size={15} /> Back
                  </button>
                  <div className="d-flex align-items-center gap-2">
                    <label className="fw-bold mb-0" style={{ fontSize: '0.8rem', color: t.headerText }}>📅 Operations Date:</label>
                    <input
                      type="date"
                      max={getTodayDateStr()}
                      value={reportDate}
                      onChange={(e) => setReportDate(e.target.value)}
                      className="form-control form-control-sm py-1 px-2 font-monospace"
                      style={{ fontSize: '0.85rem', height: '34px', width: '145px', background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                    />
                  </div>
                </div>
              </div>

              {/* Row 3: Upload MBS Product Report Box — Distinct dashed dropzone */}
              <div
                className={`flex-shrink-0 d-flex flex-column align-items-center justify-content-center p-3 rounded-3 mb-2 ${isDragging ? 'drag-active' : ''}`}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current.click()}
                style={{
                  cursor: 'pointer',
                  border: `2px dashed ${t.cardBorder}`,
                  background: t.tableRowBg,
                  minHeight: '62px',
                  transition: 'border-color 0.2s, background 0.2s'
                }}
              >
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  ref={fileInputRef}
                  onChange={(e) => { if (e.target.files.length > 0) processFile(e.target.files[0]); }}
                  className="d-none"
                />
                {isExtracting ? (
                  <div className="d-flex align-items-center gap-2 py-1" style={{ fontSize: '0.8rem', color: t.infoText }}>
                    <RefreshCw size={18} className="spinner" style={{ animation: 'spin 2s linear infinite' }} />
                    <span className="fw-bold">Processing MBS Excel File...</span>
                  </div>
                ) : (
                  <div className="text-center">
                    <div className="d-flex align-items-center justify-content-center gap-2 fw-bold mb-1" style={{ fontSize: '0.82rem', color: t.headerText }}>
                      <Upload size={18} style={{ color: t.infoText }} />
                      <span>Upload MBS Product Report (.xls / .xlsx)</span>
                    </div>
                    <div style={{ fontSize: '0.72rem', color: t.mutedText }}>
                      Drag &amp; Drop MBS report file here or <strong>Click to Browse</strong>
                    </div>
                  </div>
                )}
              </div>

              {/* Row 4: Milk Collection Entry Card (Stretches cleanly to fill space) */}
              <div className="card shadow-sm flex-grow-1 d-flex flex-column mb-2" style={{ background: t.cardBg, border: `1px solid ${t.cardBorder}`, overflow: 'hidden' }}>
                <div className="fw-bold d-flex justify-content-between align-items-center py-2 px-3 flex-shrink-0" style={{ fontSize: '0.85rem', background: t.sectionHeaderBg, borderBottom: `1px solid ${t.cardBorder}`, color: t.headerText }}>
                  <span>🥛 Milk Collection</span>
                  <span className="font-monospace rounded-2 py-1 px-2" style={{ fontSize: '0.75rem', background: t.sectionHeaderBg, color: t.numValue, fontWeight: 700, border: `1px solid ${t.cardBorder}` }}>
                    {calcTotalCollection().toLocaleString()} Ltr
                  </span>
                </div>

                <div className="card-body p-3 overflow-auto flex-grow-1 d-flex flex-column" style={{ fontSize: '0.8rem' }}>

                  {/* Total Collection Banner */}
                  <div className="p-2 rounded-2 mb-3 text-center flex-shrink-0" style={{ background: t.sectionHeaderBg, border: `1px solid ${t.cardBorder}` }}>
                    <div className="text-uppercase fw-bold" style={{ fontSize: '0.68rem', color: t.labelText }}>TOTAL COLLECTION</div>
                    <div className="fw-black font-monospace" style={{ fontSize: '1.4rem', color: t.numValue }}>
                      {calcTotalCollection().toLocaleString()} <span style={{ fontSize: '0.8rem' }}>Ltr</span>
                    </div>
                  </div>

                  {/* WYD & MDY Inputs */}
                  <div className="row g-2 mb-3 flex-shrink-0">
                    <div className="col-6">
                      <label className="form-label fw-bold mb-1" style={{ fontSize: '0.75rem', color: t.labelText }}>WYD (Ltr)</label>
                      <input
                        type="number"
                        value={wydCol || ''}
                        onChange={(e) => setWydCol(Number(e.target.value) || 0)}
                        className="form-control form-control-sm font-monospace py-1"
                        placeholder="0"
                        style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                      />
                    </div>
                    <div className="col-6">
                      <label className="form-label fw-bold mb-1" style={{ fontSize: '0.75rem', color: t.labelText }}>MDY (Ltr)</label>
                      <input
                        type="number"
                        value={mdyCol || ''}
                        onChange={(e) => setMdyCol(Number(e.target.value) || 0)}
                        className="form-control form-control-sm font-monospace py-1"
                        placeholder="0"
                        style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                      />
                    </div>
                  </div>

                  {/* Outside Purchases List */}
                  <div className="border-top pt-2 mb-3 flex-shrink-0">
                    <div className="d-flex align-items-center justify-content-between mb-1">
                      <span className="fw-bold text-uppercase" style={{ fontSize: '0.75rem', color: t.headerText }}>Outside Purchases</span>
                      <button type="button" onClick={addOutsidePurchaseRow} className="btn btn-sm py-0 px-2" style={{ fontSize: '0.7rem', background: 'transparent', border: `1px solid ${t.cardBorder}`, color: t.headerText }}>
                        <Plus size={13} /> Add
                      </button>
                    </div>
                    {outsidePurchases.map((row, idx) => (
                      <div key={idx} className="d-flex gap-1 align-items-center mb-1">
                        <input
                          type="text"
                          placeholder="Source Unit"
                          value={row.sourceUnit}
                          onChange={(e) => updateOutsidePurchase(idx, 'sourceUnit', e.target.value)}
                          className="form-control form-control-sm py-1 px-2"
                          style={{ fontSize: '0.75rem', background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                        />
                        <input
                          type="number"
                          placeholder="Qty (Ltr)"
                          value={row.quantity || ''}
                          onChange={(e) => updateOutsidePurchase(idx, 'quantity', e.target.value)}
                          className="form-control form-control-sm w-28 font-monospace py-1 px-2"
                          style={{ fontSize: '0.75rem', background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                        />
                        {outsidePurchases.length > 1 && (
                          <button type="button" onClick={() => removeOutsidePurchaseRow(idx)} className="btn btn-sm p-1" style={{ background: 'transparent', border: `1px solid ${t.cardBorder}`, color: t.dangerText }}>
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Stock Out List */}
                  <div className="border-top pt-2 mb-3 flex-shrink-0">
                    <div className="d-flex align-items-center justify-content-between mb-1">
                      <span className="fw-bold text-uppercase" style={{ fontSize: '0.75rem', color: t.dangerText }}>Stock Out</span>
                      <button type="button" onClick={addStockOutRow} className="btn btn-sm py-0 px-2" style={{ fontSize: '0.7rem', background: 'transparent', border: `1px solid ${t.cardBorder}`, color: t.dangerText }}>
                        <Plus size={13} /> Add
                      </button>
                    </div>
                    {stockOuts.length > 0 ? (
                      stockOuts.map((row, idx) => (
                        <div key={idx} className="d-flex gap-1 align-items-center mb-1">
                          <input
                            type="text"
                            placeholder="Destination Unit"
                            value={row.destinationUnit}
                            onChange={(e) => updateStockOut(idx, 'destinationUnit', e.target.value)}
                            className="form-control form-control-sm py-1 px-2"
                            style={{ fontSize: '0.75rem', background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                          />
                          <input
                            type="number"
                            placeholder="Qty (Ltr)"
                            value={row.quantity || ''}
                            onChange={(e) => updateStockOut(idx, 'quantity', e.target.value)}
                            className="form-control form-control-sm w-28 font-monospace py-1 px-2"
                            style={{ fontSize: '0.75rem', background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                          />
                          <button type="button" onClick={() => removeStockOutRow(idx)} className="btn btn-sm p-1" style={{ background: 'transparent', border: `1px solid ${t.cardBorder}`, color: t.dangerText }}>
                            <Trash2 size={13} />
                          </button>
                        </div>
                      ))
                    ) : (
                      <div className="text-muted fst-italic" style={{ fontSize: '0.72rem' }}>None recorded.</div>
                    )}
                  </div>

                  {/* Closing Stock */}
                  <div className="border-top pt-2 mt-auto">
                    <label className="form-label fw-bold mb-1" style={{ fontSize: '0.75rem', color: t.labelText }}>Milk Closing Stock (Ltr)</label>
                    <input
                      type="number"
                      value={milkClosingStock || ''}
                      onChange={(e) => setMilkClosingStock(Number(e.target.value) || 0)}
                      className="form-control form-control-sm font-monospace py-1"
                      placeholder="0"
                      style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                    />
                  </div>

                </div>
              </div>

              {/* Row 5: Action Buttons Panel — Proper hierarchy: Submit=Primary, Draft=Secondary, Cancel=Ghost */}
              <div className="rounded-3 p-2 px-3 flex-shrink-0 d-flex flex-row justify-content-between align-items-center gap-2 shadow-sm" style={{ background: t.sectionHeaderBg, border: `1px solid ${t.cardBorder}` }}>
                <button type="button" onClick={() => onBackToDashboard && onBackToDashboard(reportDate)} className="btn btn-sm px-3 py-1 fw-bold" style={{ background: 'transparent', border: `1px solid ${t.cardBorder}`, color: t.mutedText, fontSize: '0.78rem' }}>
                  Cancel
                </button>
                <div className="d-flex gap-2">
                  <button type="button" onClick={handleSaveDraft} className="btn btn-sm px-3 py-1 fw-bold d-flex align-items-center gap-1" style={{ background: 'transparent', border: `1px solid ${t.cardBorder}`, color: t.headerText, fontSize: '0.78rem' }}>
                    <Save size={14} /> Save Draft
                  </button>
                  <button type="button" onClick={handleSubmitClick} className="btn btn-sm px-3 py-1 fw-bold d-flex align-items-center gap-1" style={{ background: t.btnPrimaryBg, color: t.btnPrimaryText, border: 'none', fontSize: '0.78rem' }}>
                    <Check size={14} /> Submit Report
                  </button>
                </div>
              </div>

            </div>

            {/* RIGHT COLUMN: AUTOMATICALLY FETCHED DATA (FULL VERTICAL HEIGHT) */}
            <div className="col-lg-8 col-md-7 d-flex flex-column" style={{ height: '100%', minHeight: 0 }}>
              <div className="card shadow-sm flex-grow-1 d-flex flex-column" style={{ background: t.cardBg, border: `1px solid ${t.cardBorder}`, overflow: 'hidden' }}>
                <div className="fw-bold d-flex align-items-center justify-content-between py-2 px-3 flex-shrink-0" style={{ background: t.sectionHeaderBg, borderBottom: `1px solid ${t.cardBorder}`, color: t.headerText }}>
                  <span className="d-flex align-items-center gap-2" style={{ fontSize: '0.88rem' }}>
                    <Layers size={18} style={{ color: t.infoText }} />
                    Automatically Fetched Data (MBS Product Groups)
                  </span>
                  <div className="d-flex gap-2">
                    <button
                      type="button"
                      className="btn btn-sm py-0 px-2 fw-bold d-flex align-items-center gap-1"
                      style={{ fontSize: '0.72rem', background: 'transparent', border: `1px solid ${t.cardBorder}`, color: t.infoText }}
                      onClick={() => setShowMasterModal(true)}
                    >
                      <Database size={13} /> Product Mapping & Rules
                    </button>
                    {!mbsProductGroups && (
                      <button
                        type="button"
                        className="btn btn-sm py-0 px-2"
                        style={{ fontSize: '0.72rem', background: 'transparent', border: `1px solid ${t.cardBorder}`, color: t.infoText }}
                        onClick={() => setMbsProductGroups(buildDefaultProductGroups(productMasterList))}
                      >
                        Load Product Template
                      </button>
                    )}
                    <span className="font-monospace rounded-2 py-1 px-2" style={{ fontSize: '0.7rem', background: t.pillBg, color: t.pillText }}>
                      Editable Values
                    </span>
                  </div>
                </div>

                {/* CARD BODY SCROLLS INTERNALLY FROM TOP TO BOTTOM */}
                <div className="card-body p-3 overflow-auto flex-grow-1">
                  {mbsProductGroups ? (
                    <div className="d-flex flex-column gap-4">
                      {Object.entries(mbsProductGroups)
                        .filter(([gKey, gVal]) => gVal && gKey !== 'other' && String(gVal.groupName || '').trim().toLowerCase() !== 'other')
                        .map(([gKey, gVal]) => {
                        const formatGroupTitle = () => {
                          if (gVal?.subgrpName && String(gVal.subgrpName).toLowerCase() === 'surplus') {
                            return `${gVal.subgrpName} Group (${gVal.groupName || gKey})`;
                          }
                          if (gVal?.groupName) return `${gVal.groupName} Group`;
                          const readable = gKey.length <= 3
                            ? gKey.toUpperCase()
                            : gKey.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase()).trim();
                          return `${readable} Group`;
                        };
                        const groupTitle = formatGroupTitle();
                        const isIssueStockGroup = Boolean(gVal?.showInIssueStockSection);
                        const issueInflowLabel = gVal?.inflowLabel || 'Receipt';
                        const isUsageGroup = Boolean(gVal?.isUsage) || String(gVal?.subgrpName || '').toLowerCase() === 'surplus';

                        // Calculate total excel packs for summary display
                        const calcTotalPacks = (field) => (gVal.products || []).reduce((sum, p) => sum + (Number(p[field]) || 0), 0);
                        const totalOBPacks = calcTotalPacks('obPack');
                        const totalProdPacks = calcTotalPacks('prodNetPack');
                        const totalIssuePacks = calcTotalPacks('issuePack');
                        const totalInvPacks = calcTotalPacks('invQtyPack');
                        const totalCBPacks = calcTotalPacks('cbPack');

                        return (
                          <div key={gKey} className="mbs-group-card rounded-3 p-3 mb-3">
                            {/* Group Title Header — Neutral colors */}
                            <div className="d-flex align-items-center justify-content-between pb-2 mb-3" style={{ borderBottom: `1px solid ${t.tableBorder}` }}>
                              <h6 className="fw-black text-uppercase mb-0 d-flex align-items-center gap-2" style={{ color: t.headerText, fontSize: '0.92rem' }}>
                                <span>{groupTitle}</span>
                                <span className="font-monospace rounded-2 py-1 px-2" style={{ fontSize: '0.65rem', background: t.pillBg, color: t.pillText }}>
                                  Unit: {gVal.unit}
                                </span>
                              </h6>
                              <span style={{ fontSize: '0.75rem', fontWeight: 600, color: t.mutedText }}>
                                {(gVal.products || []).length} Product Varieties
                              </span>
                            </div>

                            {/* Product Varieties List */}
                            <div className="d-flex flex-column gap-3 mb-3">
                              {(gVal.products || []).length > 0 ? (
                                gVal.products.map((prod, pIdx) => (
                                  <div key={prod.code || pIdx} className="variety-card-box p-3 rounded-3 shadow-sm">
                                    {/* Variety Header */}
                                    <div className="d-flex align-items-center justify-content-between mb-2 pb-1" style={{ borderBottom: `1px solid ${t.tableBorder}` }}>
                                      <span className="fw-bold" style={{ fontSize: '0.86rem', color: t.headerText }}>
                                        Variety {pIdx + 1}: <span className="font-monospace" style={{ color: t.infoText }}>[{prod.code}]</span> {prod.name}
                                      </span>
                                      <div className="d-flex align-items-center gap-2" style={{ fontSize: '0.8rem' }}>
                                        <span className="fw-semibold" style={{ color: t.mutedText }}>SKU Factor:</span>
                                        <input
                                          type="number"
                                          step="0.001"
                                          value={prod.packSize}
                                          onChange={(e) => handleProductFieldChange(gKey, pIdx, 'packSize', e.target.value)}
                                          className="form-control form-control-sm font-monospace py-0 px-2 text-center fw-bold"
                                          style={{ width: '75px', fontSize: '0.8rem', height: '28px', background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                                          title="SKU Pack Size Multiplier factor"
                                        />
                                      </div>
                                    </div>

                                    {/* Variety Metrics Grid (OB, Production, Inv Qty, CB) */}
                                    <div className="table-responsive">
                                      <table className="table table-sm align-middle mb-0" style={{ fontSize: '0.8rem', borderCollapse: 'collapse' }}>
                                        <thead>
                                          <tr className="text-uppercase" style={{ fontSize: '0.72rem', letterSpacing: '0.5px' }}>
                                            <th style={{ width: '22%', color: t.labelText, borderBottom: `2px solid ${t.tableBorder}`, padding: '6px 8px' }}>Metric</th>
                                            <th style={{ width: '28%', color: t.labelText, borderBottom: `2px solid ${t.tableBorder}`, padding: '6px 8px' }}>Excel Qty (Packs)</th>
                                            <th style={{ width: '20%', textAlign: 'center', color: t.labelText, borderBottom: `2px solid ${t.tableBorder}`, padding: '6px 8px' }}>SKU Factor</th>
                                            <th style={{ width: '30%', textAlign: 'right', color: t.labelText, borderBottom: `2px solid ${t.tableBorder}`, padding: '6px 8px' }}>SKU × Qty ({gVal.unit})</th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {/* OB Row */}
                                          <tr style={{ background: t.tableRowBg }}>
                                            <td className="fw-bold text-uppercase" style={{ color: t.headerText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>OB</td>
                                            <td style={{ borderBottom: `1px solid ${t.tableBorder}`, padding: '4px 8px' }}>
                                              <input
                                                type="number"
                                                value={prod.obPack}
                                                onChange={(e) => handleProductFieldChange(gKey, pIdx, 'obPack', e.target.value)}
                                                className="form-control form-control-sm font-monospace py-0 px-2"
                                                style={{ fontSize: '0.82rem', height: '28px', background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                                              />
                                            </td>
                                            <td className="font-monospace text-center fw-bold" style={{ color: t.infoText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{prod.packSize}</td>
                                            <td className="font-monospace fw-bold text-end" style={{ fontSize: '0.86rem', color: t.numValue, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{Number(prod.obConverted || 0).toLocaleString()} {gVal.unit}</td>
                                          </tr>
                                          {/* Production / Receipt Row */}
                                          <tr>
                                            <td className="fw-bold text-uppercase" style={{ color: t.headerText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>
                                              {isIssueStockGroup ? issueInflowLabel.toUpperCase() : (isUsageGroup ? 'PRODUCTION (USAGE)' : 'PRODUCTION')}
                                            </td>
                                            <td style={{ borderBottom: `1px solid ${t.tableBorder}`, padding: '4px 8px' }}>
                                              <input
                                                type="number"
                                                value={prod.prodNetPack}
                                                onChange={(e) => handleProductFieldChange(gKey, pIdx, 'prodNetPack', e.target.value)}
                                                className="form-control form-control-sm font-monospace py-0 px-2"
                                                style={{ fontSize: '0.82rem', height: '28px', background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                                              />
                                            </td>
                                            <td className="font-monospace text-center fw-bold" style={{ color: t.infoText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{prod.packSize}</td>
                                            <td className="font-monospace fw-bold text-end" style={{ fontSize: '0.86rem', color: t.numValue, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{Number(prod.prodNetConverted || 0).toLocaleString()} {gVal.unit}</td>
                                          </tr>
                                          {/* Issue Row (for bottom stock cards, pre-filled from Excel Issued For) */}
                                          {isIssueStockGroup && (
                                            <tr style={{ background: t.tableRowBg }}>
                                              <td className="fw-bold text-uppercase" style={{ color: t.brownText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>
                                                ISSUE
                                              </td>
                                              <td style={{ borderBottom: `1px solid ${t.tableBorder}`, padding: '4px 8px' }}>
                                                <input
                                                  type="number"
                                                  value={prod.issuePack ?? 0}
                                                  onChange={(e) => handleProductFieldChange(gKey, pIdx, 'issuePack', e.target.value)}
                                                  className="form-control form-control-sm font-monospace py-0 px-2"
                                                  style={{ fontSize: '0.82rem', height: '28px', background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                                                  title="Pre-filled from Excel 'Issued For' column"
                                                />
                                              </td>
                                              <td className="font-monospace text-center fw-bold" style={{ color: t.infoText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{prod.packSize}</td>
                                              <td className="font-monospace fw-bold text-end" style={{ fontSize: '0.86rem', color: t.brownText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{Number(prod.issueConverted || 0).toLocaleString()} {gVal.unit}</td>
                                            </tr>
                                          )}
                                          {/* Inv Qty Row */}
                                          {!isIssueStockGroup && (
                                            <tr style={{ background: t.tableRowBg }}>
                                              <td className="fw-bold text-uppercase" style={{ color: t.headerText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>INV QTY</td>
                                              <td style={{ borderBottom: `1px solid ${t.tableBorder}`, padding: '4px 8px' }}>
                                                <input
                                                  type="number"
                                                  value={prod.invQtyPack}
                                                  onChange={(e) => handleProductFieldChange(gKey, pIdx, 'invQtyPack', e.target.value)}
                                                  className="form-control form-control-sm font-monospace py-0 px-2"
                                                  style={{ fontSize: '0.82rem', height: '28px', background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                                                />
                                              </td>
                                              <td className="font-monospace text-center fw-bold" style={{ color: t.infoText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{prod.packSize}</td>
                                              <td className="font-monospace fw-bold text-end" style={{ fontSize: '0.86rem', color: t.numValue, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{Number(prod.invQtyConverted || 0).toLocaleString()} {gVal.unit}</td>
                                            </tr>
                                          )}
                                          {/* CB Row */}
                                          <tr>
                                            <td className="fw-bold text-uppercase" style={{ color: t.headerText, padding: '6px 8px' }}>CB</td>
                                            <td style={{ padding: '4px 8px' }}>
                                              <input
                                                type="number"
                                                value={prod.cbPack}
                                                onChange={(e) => handleProductFieldChange(gKey, pIdx, 'cbPack', e.target.value)}
                                                className="form-control form-control-sm font-monospace py-0 px-2"
                                                style={{ fontSize: '0.82rem', height: '28px', background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                                              />
                                            </td>
                                            <td className="font-monospace text-center fw-bold" style={{ color: t.infoText, padding: '6px 8px' }}>{prod.packSize}</td>
                                            <td className="font-monospace fw-bold text-end" style={{ fontSize: '0.86rem', color: t.numValue, padding: '6px 8px' }}>{Number(prod.cbConverted || 0).toLocaleString()} {gVal.unit}</td>
                                          </tr>
                                        </tbody>
                                      </table>
                                    </div>
                                  </div>
                                ))
                              ) : (
                                <div className="text-muted fst-italic" style={{ fontSize: '0.8rem' }}>No products mapped in this group.</div>
                              )}
                            </div>

                            {/* Group Totals Summary Box — Flat styled, high-contrast */}
                            <div className="rounded-3 p-3" style={{ fontSize: '0.8rem', background: t.sectionHeaderBg, border: `1px solid ${t.cardBorder}` }}>
                              <div className="fw-bold text-uppercase pb-1 mb-2" style={{ fontSize: '0.78rem', color: t.headerText, borderBottom: `1px solid ${t.tableBorder}` }}>
                                {groupTitle} Consolidated Totals
                              </div>
                              <div className="table-responsive">
                                <table className="table table-sm mb-0 align-middle font-monospace" style={{ fontSize: '0.8rem', borderCollapse: 'collapse' }}>
                                  <thead>
                                    <tr className="text-uppercase" style={{ fontSize: '0.72rem' }}>
                                      <th style={{ color: t.labelText, borderBottom: `2px solid ${t.tableBorder}`, padding: '6px 8px' }}>Group Metric</th>
                                      <th style={{ color: t.labelText, borderBottom: `2px solid ${t.tableBorder}`, padding: '6px 8px', textAlign: 'right' }}>Total Excel Qty (Packs)</th>
                                      <th style={{ color: t.labelText, borderBottom: `2px solid ${t.tableBorder}`, padding: '6px 8px', textAlign: 'right' }}>Calculated SKU × Qty Total</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    <tr style={{ background: t.tableRowBg }}>
                                      <td className="fw-bold" style={{ color: t.headerText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>Total OB</td>
                                      <td className="text-end" style={{ color: t.headerText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{totalOBPacks.toLocaleString()} Packs</td>
                                      <td className="fw-bold text-end" style={{ fontSize: '0.86rem', color: t.numValue, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{Number(gVal.totalOB || 0).toLocaleString()} {gVal.unit}</td>
                                    </tr>
                                    <tr>
                                      <td className="fw-bold" style={{ color: t.headerText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>
                                        {isIssueStockGroup ? `Total ${issueInflowLabel}` : 'Total Production'}
                                      </td>
                                      <td className="text-end" style={{ color: t.headerText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{totalProdPacks.toLocaleString()} Packs</td>
                                      <td className="fw-bold text-end" style={{ fontSize: '0.86rem', color: t.numValue, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{Number(gVal.totalNetProd || 0).toLocaleString()} {gVal.unit}</td>
                                    </tr>
                                    {isIssueStockGroup ? (
                                      <tr style={{ background: t.tableRowBg }}>
                                        <td className="fw-bold" style={{ color: t.brownText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>Total Issue</td>
                                        <td className="text-end" style={{ color: t.brownText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{totalIssuePacks.toLocaleString()} Packs</td>
                                        <td className="fw-bold text-end" style={{ fontSize: '0.86rem', color: t.brownText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{Number(gVal.totalIssue || 0).toLocaleString()} {gVal.unit}</td>
                                      </tr>
                                    ) : (
                                      <tr style={{ background: t.tableRowBg }}>
                                        <td className="fw-bold" style={{ color: t.headerText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>Total INV</td>
                                        <td className="text-end" style={{ color: t.headerText, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{totalInvPacks.toLocaleString()} Packs</td>
                                        <td className="fw-bold text-end" style={{ fontSize: '0.86rem', color: t.numValue, borderBottom: `1px solid ${t.tableBorder}`, padding: '6px 8px' }}>{Number(gVal.totalInvQty || 0).toLocaleString()} {gVal.unit}</td>
                                      </tr>
                                    )}
                                    <tr>
                                      <td className="fw-bold" style={{ color: t.headerText, padding: '6px 8px' }}>Total CB</td>
                                      <td className="text-end" style={{ color: t.headerText, padding: '6px 8px' }}>{totalCBPacks.toLocaleString()} Packs</td>
                                      <td className="fw-bold text-end" style={{ fontSize: '0.86rem', color: t.numValue, padding: '6px 8px' }}>{Number(gVal.totalCB || 0).toLocaleString()} {gVal.unit}</td>
                                    </tr>
                                  </tbody>
                                </table>
                              </div>
                            </div>

                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-center py-5 text-muted">
                      <Layers size={36} className="mb-2 opacity-50" />
                      <h6>No MBS Report Data Available</h6>
                      <p style={{ fontSize: '0.75rem' }} className="mb-3">
                        Upload an ERP/MBS Excel report above or click below to populate the editable template.
                      </p>
                      <button
                        type="button"
                        className="btn btn-sm px-3 fw-semibold"
                        style={{ background: 'transparent', border: `1px solid ${t.cardBorder}`, color: t.infoText, borderRadius: '6px' }}
                        onClick={() => setMbsProductGroups(buildDefaultProductGroups(productMasterList))}
                      >
                        Load Product Master Template
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

          </div>

          {/* Confirmation Dialog Overlay */}
          {showConfirmSubmit && (
            <div className="confirm-overlay">
              <div className="confirm-box" style={{ background: t.cardBg, border: `1px solid ${t.cardBorder}`, color: t.headerText }}>
                <h5 className="fw-bold mb-3 d-flex align-items-center gap-2" style={{ color: t.cautionText }}>
                  <AlertTriangle size={22} /> Confirm Submission
                </h5>
                <p className="mb-4" style={{ fontSize: '0.85rem', color: t.mutedText }}>
                  Are you sure you want to submit the daily operations report for <strong style={{ color: t.headerText }}>{reportDate}</strong>?
                  This will update the plant dashboard viewer immediately.
                </p>
                <div className="d-flex justify-content-end gap-3">
                  <button type="button" onClick={() => setShowConfirmSubmit(false)} className="btn btn-sm px-3 fw-semibold" style={{ background: 'transparent', border: `1px solid ${t.cardBorder}`, color: t.mutedText, borderRadius: '6px' }}>
                    Cancel
                  </button>
                  <button type="button" onClick={handleConfirmSubmit} className="btn btn-sm px-4 fw-bold" style={{ background: t.btnPrimaryBg, color: '#ffffff', border: 'none', borderRadius: '6px' }}>
                    Submit
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Product Master Manager Modal — Subgroup Wise Mapping & Add Option */}
          {showMasterModal && (
            <div className="confirm-overlay" style={{ zIndex: 1050 }}>
              <div className="confirm-box p-4" style={{ maxWidth: '1150px', width: '95%', maxHeight: '90vh', overflowY: 'auto', background: t.cardBg, border: `1px solid ${t.cardBorder}`, color: t.headerText, borderRadius: '14px', boxShadow: '0 20px 40px rgba(0,0,0,0.4)' }}>

                {/* Modal Header */}
                <div className="d-flex align-items-center justify-content-between border-bottom pb-2 mb-3" style={{ borderColor: t.cardBorder }}>
                  <div className="d-flex align-items-center gap-2">
                    <Database size={22} style={{ color: t.infoText }} />
                    <div>
                      <h5 className="fw-bold mb-0" style={{ color: t.headerText }}>Subgroup Wise Product Mapping Table</h5>
                      <span style={{ fontSize: '0.75rem', color: t.mutedText }}>
                        Manage product master codes, subgroup mappings, and conversion rules
                      </span>
                    </div>
                  </div>
                  <div className="d-flex gap-2">
                    <button
                      className="btn btn-sm fw-bold d-flex align-items-center gap-1"
                      onClick={openAddProductForm}
                      style={{ background: '#16a34a', color: '#ffffff', border: 'none', borderRadius: '6px' }}
                    >
                      <Plus size={14} /> Add Product
                    </button>
                    <button className="btn btn-sm" onClick={handleCloseMasterModal} style={{ background: t.pillBg, border: `1px solid ${t.cardBorder}`, color: t.headerText, borderRadius: '6px' }}>
                      Close
                    </button>
                  </div>
                </div>

                {/* Conversion Rule Info Banner */}
                <div className="py-2 px-3 mb-3 d-flex flex-wrap align-items-center justify-content-between gap-2 rounded-2" style={{ fontSize: '0.78rem', background: isDark ? 'rgba(56, 189, 248, 0.1)' : '#eff6ff', border: isDark ? '1px solid rgba(56, 189, 248, 0.25)' : '1px solid #bfdbfe', color: isDark ? '#38bdf8' : '#1d4ed8' }}>
                  <div className="d-flex align-items-center gap-3">
                    <span>🧈 <strong>Ghee Rule (Subgroup 5):</strong> <code>sku = sku * 0.9</code></span>
                    <span>•</span>
                    <span>🥛 <strong>Curd Rule (Subgroup 2):</strong> <code>sku = sku * 1.03</code> (Liters conversion)</span>
                  </div>
                  <div className="fw-bold" style={{ color: t.headerText }}>
                    Total Products: {productMasterList.length}
                  </div>
                </div>

                {/* Subgroup Filters Bar & Search Box */}
                <div className="row g-2 align-items-center mb-3">
                  <div className="col-md-8 d-flex flex-wrap gap-1">
                    <button
                      type="button"
                      className="btn btn-xs px-2 py-1"
                      style={{
                        fontSize: '0.72rem',
                        borderRadius: '6px',
                        background: subgrpFilter === 'ALL' ? t.btnPrimaryBg : t.cardBg,
                        color: subgrpFilter === 'ALL' ? '#ffffff' : t.mutedText,
                        border: `1px solid ${subgrpFilter === 'ALL' ? t.btnPrimaryBg : t.cardBorder}`,
                        fontWeight: 600
                      }}
                      onClick={() => setSubgrpFilter('ALL')}
                    >
                      All Subgroups ({productMasterList.length})
                    </button>
                    {dynamicSubgroups.map(sg => {
                      const count = productMasterList.filter(p => Number(p.subgrpCode) === sg.code).length;
                      const isActive = Number(subgrpFilter) === sg.code;
                      return (
                        <button
                          key={sg.code}
                          type="button"
                          className="btn btn-xs px-2 py-1"
                          style={{
                            fontSize: '0.72rem',
                            borderRadius: '6px',
                            background: isActive ? (isDark ? '#382a10' : '#fef3c7') : t.cardBg,
                            color: isActive ? (isDark ? '#fde047' : '#92400e') : t.mutedText,
                            border: `1px solid ${isActive ? (isDark ? '#78350f' : '#fde68a') : t.cardBorder}`,
                            fontWeight: 600
                          }}
                          onClick={() => setSubgrpFilter(String(sg.code))}
                        >
                          {sg.name} ({count})
                        </button>
                      );
                    })}
                  </div>
                  <div className="col-md-4">
                    <input
                      type="text"
                      placeholder="Search code, product name, short name..."
                      value={searchMasterQuery}
                      onChange={e => setSearchMasterQuery(e.target.value)}
                      className="form-control form-control-sm"
                      style={{ fontSize: '0.78rem', background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                    />
                  </div>
                </div>

                {masterFormError && (
                  <div className="alert alert-danger py-2 px-3 mb-3 d-flex align-items-center justify-content-between" style={{ fontSize: '0.8rem' }}>
                    <span>⚠️ {masterFormError}</span>
                    <button type="button" className="btn-close btn-sm" onClick={() => setMasterFormError('')} aria-label="Close" />
                  </div>
                )}

                {/* Add Product Form */}
                {isAddingProduct && (
                  <form onSubmit={handleCreateMasterItem} className="p-3 mb-3 rounded-3" style={{ background: t.sectionHeaderBg, border: `1px solid ${t.cardBorder}` }}>
                    <div className="d-flex align-items-center justify-content-between mb-2">
                      <h6 className="fw-bold mb-0" style={{ color: isDark ? '#4ade80' : '#16a34a' }}>➕ Add New Product Mapping</h6>
                      <button type="button" className="btn btn-sm btn-link p-0 text-decoration-none" style={{ color: t.mutedText }} onClick={() => { setIsAddingProduct(false); setMasterFormError(''); }}>Cancel</button>
                    </div>
                    <div className="row g-2">
                      <div className="col-md-2">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Product Code *</label>
                        <input
                          type="number"
                          required
                          placeholder="Enter unique code"
                          value={newProduct.productCode}
                          onChange={e => setNewProduct({ ...newProduct, productCode: e.target.value })}
                          className="form-control form-control-sm font-monospace"
                          style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                        />
                      </div>
                      <div className="col-md-4">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Product Name *</label>
                        <input
                          type="text"
                          required
                          placeholder="Enter product name"
                          value={newProduct.productName}
                          onChange={e => setNewProduct({ ...newProduct, productName: e.target.value })}
                          className="form-control form-control-sm"
                          style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                        />
                      </div>
                      <div className="col-md-3">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Subgroup (from DB)</label>
                        <select
                          value={useCustomSubgroup ? '__CUSTOM__' : newProduct.subgrpCode}
                          onChange={e => {
                            if (e.target.value === '__CUSTOM__') {
                              setUseCustomSubgroup(true);
                              setNewProduct({ ...newProduct, subgrpCode: '', subgrpName: '', group: '' });
                              return;
                            }
                            setUseCustomSubgroup(false);
                            const code = Number(e.target.value);
                            const sg = dynamicSubgroups.find(p => p.code === code);
                            if (sg) {
                              setNewProduct({
                                ...newProduct,
                                subgrpCode: sg.code,
                                subgrpName: sg.name,
                                maingrpCode: sg.maingrpCode,
                                maingrpName: sg.maingrpName,
                                group: sg.group,
                                groupUnit: sg.defaultUnit
                              });
                            }
                          }}
                          className="form-select form-select-sm"
                          style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                        >
                          {dynamicSubgroups.map(p => (
                            <option key={p.code} value={p.code}>{p.code}: {p.name}</option>
                          ))}
                          <option value="__CUSTOM__">+ Add New Subgroup / Group</option>
                        </select>
                      </div>
                      <div className="col-md-3">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Dashboard Group *</label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. SNP, Surplus, Butter"
                          value={newProduct.group}
                          onChange={e => setNewProduct({ ...newProduct, group: e.target.value })}
                          className="form-control form-control-sm"
                          style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                        />
                      </div>
                    </div>

                    <div className="row g-2 mt-1 align-items-center">
                      <div className="col-md-2">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Short Name</label>
                        <input
                          type="text"
                          placeholder="Optional short code"
                          value={newProduct.shortName}
                          onChange={e => setNewProduct({ ...newProduct, shortName: e.target.value })}
                          className="form-control form-control-sm font-monospace"
                          style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                        />
                      </div>
                      <div className="col-md-2">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Subgrp Code *</label>
                        <input
                          type="number"
                          required
                          value={newProduct.subgrpCode}
                          onChange={e => setNewProduct({ ...newProduct, subgrpCode: e.target.value === '' ? '' : Number(e.target.value) })}
                          className="form-control form-control-sm"
                          style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                        />
                      </div>
                      <div className="col-md-2">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Subgrp Name *</label>
                        <input
                          type="text"
                          required
                          value={newProduct.subgrpName}
                          onChange={e => setNewProduct({ ...newProduct, subgrpName: e.target.value, group: useCustomSubgroup ? e.target.value : newProduct.group })}
                          className="form-control form-control-sm"
                          style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                        />
                      </div>
                      <div className="col-md-2">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Maingrp Code / Name</label>
                        <select
                          value={newProduct.maingrpCode}
                          onChange={e => {
                            const code = Number(e.target.value);
                            setNewProduct({
                              ...newProduct,
                              maingrpCode: code,
                              maingrpName: code === 1 ? 'Milk Packets' : 'Products'
                            });
                          }}
                          className="form-select form-select-sm"
                          style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                        >
                          <option value={1}>1: Milk Packets</option>
                          <option value={2}>2: Products</option>
                        </select>
                      </div>
                      <div className="col-md-1">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Unit</label>
                        <select
                          value={newProduct.groupUnit}
                          onChange={e => setNewProduct({ ...newProduct, groupUnit: e.target.value })}
                          className="form-select form-select-sm font-monospace"
                          style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                        >
                          <option value="ltr">ltr</option>
                          <option value="kgs">kgs</option>
                        </select>
                      </div>
                      <div className="col-md-1">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Nos</label>
                        <input
                          type="number"
                          value={newProduct.groupNos}
                          onChange={e => setNewProduct({ ...newProduct, groupNos: e.target.value })}
                          className="form-control form-control-sm"
                          style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                        />
                      </div>
                      <div className="col-md-2">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Base SKU Vol / Wt</label>
                        <input
                          type="number"
                          step="0.0001"
                          value={newProduct.baseVal}
                          onChange={e => setNewProduct({ ...newProduct, baseVal: e.target.value, groupValue: e.target.value })}
                          className="form-control form-control-sm font-monospace fw-bold"
                          style={{ background: t.inputBg, color: t.cautionText, border: `1px solid ${t.inputBorder}` }}
                        />
                      </div>
                    </div>

                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-2 pt-2 border-top" style={{ borderColor: t.cardBorder }}>
                      <div className="d-flex flex-wrap align-items-center gap-3">
                        <div className="form-check form-switch small mb-0">
                          <input
                            type="checkbox"
                            className="form-check-input"
                            id="autoCalculateCheckNew"
                            checked={newProduct.autoCalculateSku}
                            onChange={e => setNewProduct({ ...newProduct, autoCalculateSku: e.target.checked })}
                          />
                          <label className="form-check-label" htmlFor="autoCalculateCheckNew" style={{ fontSize: '0.75rem', color: t.infoText }}>
                            Auto-apply Conversion Rules (Ghee <code>* 0.9</code>, Curd <code>* 1.03</code>)
                          </label>
                        </div>
                        <div className="form-check form-switch small mb-0">
                          <input
                            type="checkbox"
                            className="form-check-input"
                            id="bottomStockSectionNew"
                            checked={Boolean(newProduct.showInIssueStockSection)}
                            onChange={e => setNewProduct({ ...newProduct, showInIssueStockSection: e.target.checked })}
                          />
                          <label className="form-check-label fw-semibold" htmlFor="bottomStockSectionNew" style={{ fontSize: '0.75rem', color: t.brownText }}>
                            Show in Bottom Stock Section (OB / Issue / CB cards)
                          </label>
                        </div>
                        {newProduct.showInIssueStockSection && (
                          <div className="d-flex align-items-center gap-1">
                            <span style={{ fontSize: '0.72rem', color: t.labelText }}>Inflow Label:</span>
                            <select
                              value={newProduct.issueSectionInflowLabel || 'Receipt'}
                              onChange={e => setNewProduct({ ...newProduct, issueSectionInflowLabel: e.target.value })}
                              className="form-select form-select-sm"
                              style={{ width: 'auto', fontSize: '0.72rem', background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                            >
                              <option value="Receipt">Receipt</option>
                              <option value="Production">Production</option>
                            </select>
                          </div>
                        )}
                      </div>
                      <div className="d-flex align-items-center gap-3">
                        <span className="small" style={{ color: t.headerText }}>
                          Final Group Value (SKU): <strong className="font-monospace" style={{ fontSize: '0.9rem', color: isDark ? '#4ade80' : '#16a34a' }}>
                            {newProduct.autoCalculateSku
                              ? calculateGroupValueFrontend(newProduct.subgrpCode, newProduct.productCode, newProduct.baseVal, newProduct.groupUnit)
                              : newProduct.groupValue}
                          </strong>
                        </span>
                        <button type="submit" className="btn btn-sm px-3 fw-bold" style={{ background: '#16a34a', color: '#ffffff', border: 'none', borderRadius: '6px' }}>Save New Product</button>
                      </div>
                    </div>
                  </form>
                )}

                {/* Edit Product Form */}
                {editingItem && (
                  <form onSubmit={handleSaveMasterItem} className="p-3 mb-3 rounded-3" style={{ background: t.sectionHeaderBg, border: `1px solid ${t.cardBorder}` }}>
                    <div className="d-flex align-items-center justify-content-between mb-2">
                      <h6 className="fw-bold mb-0" style={{ color: t.infoText }}>✏️ Edit Product Master Mapping (Code: {editingItem.productCode})</h6>
                      <button type="button" className="btn btn-sm btn-link p-0 text-decoration-none" style={{ color: t.mutedText }} onClick={() => { setEditingItem(null); setMasterFormError(''); }}>Cancel</button>
                    </div>
                    <div className="row g-2">
                      <div className="col-md-2">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Code</label>
                        <input type="number" value={editingItem.productCode} onChange={e => setEditingItem({ ...editingItem, productCode: e.target.value })} className="form-control form-control-sm font-monospace" style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }} />
                      </div>
                      <div className="col-md-4">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Product Name</label>
                        <input type="text" value={editingItem.productName} onChange={e => setEditingItem({ ...editingItem, productName: e.target.value })} className="form-control form-control-sm" style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }} />
                      </div>
                      <div className="col-md-3">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Subgrp Name</label>
                        <input type="text" value={editingItem.subgrpName} onChange={e => setEditingItem({ ...editingItem, subgrpName: e.target.value })} className="form-control form-control-sm" style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }} />
                      </div>
                      <div className="col-md-3">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Dashboard Group</label>
                        <input type="text" value={editingItem.group || ''} onChange={e => setEditingItem({ ...editingItem, group: e.target.value })} className="form-control form-control-sm" style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }} />
                      </div>
                    </div>

                    <div className="row g-2 mt-1 align-items-center">
                      <div className="col-md-2">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Short Name</label>
                        <input type="text" value={editingItem.shortName || ''} onChange={e => setEditingItem({ ...editingItem, shortName: e.target.value })} className="form-control form-control-sm font-monospace" style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }} />
                      </div>
                      <div className="col-md-2">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Subgrp Code</label>
                        <input type="number" value={editingItem.subgrpCode} onChange={e => setEditingItem({ ...editingItem, subgrpCode: Number(e.target.value) })} className="form-control form-control-sm" style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }} />
                      </div>
                      <div className="col-md-2">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Maingrp Name</label>
                        <input type="text" value={editingItem.maingrpName} onChange={e => setEditingItem({ ...editingItem, maingrpName: e.target.value })} className="form-control form-control-sm" style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }} />
                      </div>
                      <div className="col-md-2">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Group Unit</label>
                        <select value={editingItem.groupUnit} onChange={e => setEditingItem({ ...editingItem, groupUnit: e.target.value })} className="form-select form-select-sm font-monospace" style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}>
                          <option value="ltr">ltr</option>
                          <option value="kgs">kgs</option>
                        </select>
                      </div>
                      <div className="col-md-1">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Nos</label>
                        <input type="number" value={editingItem.groupNos} onChange={e => setEditingItem({ ...editingItem, groupNos: e.target.value })} className="form-control form-control-sm" style={{ background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }} />
                      </div>
                      <div className="col-md-3">
                        <label style={{ fontSize: '0.7rem', color: t.labelText }}>Group Value (SKU)</label>
                        <input
                          type="number"
                          step="0.0001"
                          value={editingItem.groupValue}
                          onChange={e => setEditingItem({ ...editingItem, groupValue: e.target.value, packSizeMultiplier: e.target.value })}
                          className="form-control form-control-sm font-monospace fw-bold"
                          style={{ background: t.inputBg, color: isDark ? '#4ade80' : '#16a34a', border: `1px solid ${t.inputBorder}` }}
                        />
                      </div>
                    </div>

                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-2 pt-2 border-top" style={{ borderColor: t.cardBorder }}>
                      <div className="form-check form-switch small mb-0">
                        <input
                          type="checkbox"
                          className="form-check-input"
                          id="bottomStockSectionEdit"
                          checked={Boolean(editingItem.showInIssueStockSection)}
                          onChange={e => setEditingItem({ ...editingItem, showInIssueStockSection: e.target.checked })}
                        />
                        <label className="form-check-label fw-semibold" htmlFor="bottomStockSectionEdit" style={{ fontSize: '0.75rem', color: t.brownText }}>
                          Show in Bottom Stock Section (OB / Issue / CB cards; removes from main Products table)
                        </label>
                      </div>
                      {editingItem.showInIssueStockSection && (
                        <div className="d-flex align-items-center gap-1">
                          <span style={{ fontSize: '0.72rem', color: t.labelText }}>Inflow Label:</span>
                          <select
                            value={editingItem.issueSectionInflowLabel || 'Receipt'}
                            onChange={e => setEditingItem({ ...editingItem, issueSectionInflowLabel: e.target.value })}
                            className="form-select form-select-sm"
                            style={{ width: 'auto', fontSize: '0.72rem', background: t.inputBg, color: t.inputText, border: `1px solid ${t.inputBorder}` }}
                          >
                            <option value="Receipt">Receipt</option>
                            <option value="Production">Production</option>
                          </select>
                        </div>
                      )}
                      <div className="d-flex justify-content-end gap-2">
                        <button type="button" className="btn btn-sm" onClick={() => { setEditingItem(null); setMasterFormError(''); }} style={{ background: t.pillBg, border: `1px solid ${t.cardBorder}`, color: t.headerText }}>Cancel</button>
                        <button type="submit" className="btn btn-sm fw-bold" style={{ background: t.btnPrimaryBg, color: '#ffffff', border: 'none', borderRadius: '6px' }}>Update Mapping</button>
                      </div>
                    </div>
                  </form>
                )}

                {/* Subgroup Wise Products Table */}
                <div className="table-responsive rounded-2" style={{ maxHeight: '420px', border: `1px solid ${t.tableBorder}` }}>
                  <table className="table table-hover align-middle mb-0" style={{ fontSize: '0.75rem', color: t.headerText, background: t.cardBg }}>
                    <thead className="sticky-top" style={{ background: t.sectionHeaderBg, borderBottom: `2px solid ${t.tableBorder}` }}>
                      <tr>
                        <th style={{ background: t.sectionHeaderBg, color: t.mutedText, borderBottom: `1px solid ${t.tableBorder}` }}>Product Code</th>
                        <th style={{ background: t.sectionHeaderBg, color: t.mutedText, borderBottom: `1px solid ${t.tableBorder}` }}>Product Name</th>
                        <th style={{ background: t.sectionHeaderBg, color: t.mutedText, borderBottom: `1px solid ${t.tableBorder}` }} className="text-center">Subgrp Code</th>
                        <th style={{ background: t.sectionHeaderBg, color: t.mutedText, borderBottom: `1px solid ${t.tableBorder}` }}>Subgrp Name</th>
                        <th style={{ background: t.sectionHeaderBg, color: t.mutedText, borderBottom: `1px solid ${t.tableBorder}` }} className="text-center">Maingrp Code</th>
                        <th style={{ background: t.sectionHeaderBg, color: t.mutedText, borderBottom: `1px solid ${t.tableBorder}` }}>Maingrp Name</th>
                        <th style={{ background: t.sectionHeaderBg, color: t.mutedText, borderBottom: `1px solid ${t.tableBorder}` }}>Short Name</th>
                        <th style={{ background: t.sectionHeaderBg, color: t.mutedText, borderBottom: `1px solid ${t.tableBorder}` }}>Group Unit</th>
                        <th style={{ background: t.sectionHeaderBg, color: t.mutedText, borderBottom: `1px solid ${t.tableBorder}` }} className="text-center">Group Nos</th>
                        <th style={{ background: t.sectionHeaderBg, color: t.mutedText, borderBottom: `1px solid ${t.tableBorder}` }}>Group Value</th>
                        <th style={{ background: t.sectionHeaderBg, color: t.mutedText, borderBottom: `1px solid ${t.tableBorder}` }} className="text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {productMasterList
                        .filter(item => {
                          const matchesSubgroup = subgrpFilter === 'ALL' || Number(item.subgrpCode) === Number(subgrpFilter);
                          const q = searchMasterQuery.toLowerCase().trim();
                          const matchesSearch = !q ||
                            String(item.productCode).includes(q) ||
                            (item.productName || '').toLowerCase().includes(q) ||
                            (item.shortName || '').toLowerCase().includes(q) ||
                            (item.subgrpName || '').toLowerCase().includes(q);
                          return matchesSubgroup && matchesSearch;
                        })
                        .map(item => {
                          const sCode = Number(item.subgrpCode);
                          const isGhee = sCode === 5;
                          const isCurd = sCode === 2;

                          return (
                            <tr key={item.productCode} style={{ borderBottom: `1px solid ${t.tableBorder}`, background: t.cardBg }}>
                              <td className="fw-bold font-monospace" style={{ color: t.cautionText }}>{item.productCode}</td>
                              <td className="fw-semibold" style={{ color: t.headerText }}>{item.productName}</td>
                              <td className="font-monospace text-center" style={{ color: t.mutedText }}>{item.subgrpCode}</td>
                              <td>
                                <span className="badge" style={{ fontSize: '0.7rem', background: t.pillBg, color: t.pillText, border: `1px solid ${t.cardBorder}` }}>
                                  {item.subgrpName}
                                </span>
                                {item.showInIssueStockSection && (
                                  <span className="badge ms-1" style={{ fontSize: '0.62rem', background: isDark ? '#382a10' : '#fef3c7', color: isDark ? '#fde047' : '#92400e' }}>
                                    Bottom Cards
                                  </span>
                                )}
                              </td>
                              <td className="font-monospace text-center" style={{ color: t.mutedText }}>{item.maingrpCode}</td>
                              <td style={{ color: t.mutedText }}>{item.maingrpName}</td>
                              <td className="font-monospace" style={{ color: t.infoText }}>{item.shortName || '--'}</td>
                              <td className="font-monospace" style={{ color: t.headerText }}>{item.groupUnit}</td>
                              <td className="font-monospace text-center" style={{ color: t.mutedText }}>{item.groupNos}</td>
                              <td className="font-monospace fw-bold" style={{ fontSize: '0.82rem', color: isDark ? '#4ade80' : '#16a34a' }}>
                                {item.groupValue}
                                {isGhee && item.groupUnit === 'kgs' && Number(item.groupValue) < Number(item.groupNos || 1) && (
                                  <span className="badge ms-1" style={{ fontSize: '0.62rem', background: isDark ? '#382a10' : '#fef3c7', color: isDark ? '#fde047' : '#92400e' }}>0.9x</span>
                                )}
                                {isCurd && item.groupUnit === 'ltr' && (
                                  <span className="badge ms-1" style={{ fontSize: '0.62rem', background: isDark ? 'rgba(56, 189, 248, 0.2)' : '#e0f2fe', color: t.infoText }}>1.03x</span>
                                )}
                              </td>
                              <td className="text-center">
                                <div className="d-flex align-items-center justify-content-center gap-1">
                                  <button
                                    className="btn btn-sm p-1 py-0"
                                    style={{ fontSize: '0.7rem', background: 'transparent', border: `1px solid ${t.cardBorder}`, color: t.infoText }}
                                    onClick={() => { setMasterFormError(''); setIsAddingProduct(false); setEditingItem({ ...item, originalProductCode: item.productCode }); }}
                                  >
                                    Edit
                                  </button>
                                  <button
                                    className="btn btn-sm p-1 py-0"
                                    style={{ fontSize: '0.7rem', background: 'transparent', border: `1px solid ${t.cardBorder}`, color: t.dangerText }}
                                    onClick={() => handleDeleteMasterItem(item.productCode)}
                                  >
                                    Delete
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>

              </div>
            </div>
          )}

        </div>
      );
    };

    export default ReportEntry;

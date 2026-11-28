import type { MarketplaceType, Order, OrderLineItem, Product, XmlSource } from '@/types/sopyo';

const ORDER_STATUS_RANK: Record<Order['status'], number> = {
  pending: 1,
  ready_to_ship: 2,
  shipped: 3,
  delivered: 4,
  cancelled: 5
};

function mergePackagesByOrderNumber(pulled: Partial<Order>[]): Partial<Order>[] {
  const byOrderNum = new Map<string, Partial<Order>>();

  for (const raw of pulled) {
    const orderNumber = String(raw.orderNumber || '').trim();
    if (!orderNumber) continue;

    const prev = byOrderNum.get(orderNumber);
    if (!prev) {
      byOrderNum.set(orderNumber, {
        ...raw,
        orderNumber,
        items: [...(raw.items || [])]
      });
      continue;
    }

    // Aynı sipariş numarası altında birden fazla kargo paketi varsa kalemleri tekilleştirerek birleştir
    const existingItems = prev.items || [];
    const seenLineKey = new Set(
      existingItems.map((it) => `${it.sku}::${it.barcode}::${it.size || ''}`)
    );
    const mergedItems = [...existingItems];
    let addedAmount = 0;

    for (const item of raw.items || []) {
      const key = `${item.sku}::${item.barcode}::${item.size || ''}`;
      if (!seenLineKey.has(key)) {
        seenLineKey.add(key);
        mergedItems.push(item);
        addedAmount += Number(item.unitPrice || 0) * Number(item.quantity || 1);
      }
    }

    const nextStatus = raw.status || prev.status || 'ready_to_ship';
    const prevStatus = prev.status || 'ready_to_ship';
    const chosenStatus =
      nextStatus === 'cancelled' && prevStatus !== 'cancelled'
        ? prevStatus
        : ORDER_STATUS_RANK[nextStatus] >= ORDER_STATUS_RANK[prevStatus]
        ? nextStatus
        : prevStatus;

    byOrderNum.set(orderNumber, {
      ...prev,
      status: chosenStatus,
      cargoTrackingNumber: raw.cargoTrackingNumber || prev.cargoTrackingNumber || '',
      cargoBarcode: raw.cargoBarcode || prev.cargoBarcode || orderNumber,
      cargoCompany: raw.cargoCompany || prev.cargoCompany,
      packageNumber: prev.packageNumber || raw.packageNumber,
      totalAmount: Number(((prev.totalAmount || 0) + addedAmount).toFixed(2)),
      items: mergedItems
    });
  }

  return Array.from(byOrderNum.values());
}

function adjustProductStockForItems(params: {
  tenantId: string;
  items: OrderLineItem[];
  direction: 'deduct' | 'release';
  products: Product[];
  xmlSourcesById: Map<string, XmlSource>;
  affectedProducts: Map<string, Product>;
}): void {
  const { tenantId, items, direction, products, xmlSourcesById, affectedProducts } = params;

  for (const item of items) {
    const sku = String(item.sku || '').trim();
    const barcode = String(item.barcode || '').trim();
    if (!sku && !barcode) continue;

    const prod = products.find(
      (p) =>
        p.tenantId === tenantId &&
        ((sku !== '' && p.stockCode === sku) ||
          p.variants.some(
            (v) => (sku !== '' && v.sku === sku) || (barcode !== '' && v.barcode === barcode)
          ))
    );
    if (!prod) continue;

    const xmlSrc = xmlSourcesById.get(prod.xmlSourceId);
    const qtyDelta =
      Math.max(1, Number(item.quantity || 1)) *
      Math.max(1, Number(prod.stockDeductionPerSale || 1));

    let matchedVariants = prod.variants.filter(
      (v) => (sku !== '' && v.sku === sku) || (barcode !== '' && v.barcode === barcode)
    );
    if (matchedVariants.length === 0 && sku !== '' && prod.stockCode === sku) {
      if (prod.variants.length === 1) {
        matchedVariants = [prod.variants[0]];
      } else if (item.size) {
        const sizeNorm = item.size.trim().toLocaleLowerCase('tr-TR');
        const bySize = prod.variants.filter(
          (v) => (v.size || '').trim().toLocaleLowerCase('tr-TR') === sizeNorm
        );
        if (bySize.length > 0) {
          matchedVariants = [bySize[0]];
        }
      }
    }

    if (matchedVariants.length === 0) continue;

    for (const v of matchedVariants) {
      const currentReserved = Math.max(0, Number(v.reservedStock || 0));
      v.reservedStock =
        direction === 'deduct'
          ? currentReserved + qtyDelta
          : Math.max(0, currentReserved - qtyDelta);

      const afterReserveRaw = Math.max(0, Math.floor(Number(v.xmlStock || 0)) - v.reservedStock);
      v.netStock =
        xmlSrc?.criticalStockEnabled && afterReserveRaw <= xmlSrc.criticalStockAmount
          ? 0
          : afterReserveRaw;
    }

    prod.reservedOrderStock = prod.variants.reduce(
      (sum, v) => sum + Math.max(0, Number(v.reservedStock || 0)),
      0
    );
    prod.netAvailableStock = prod.variants.reduce(
      (sum, v) => sum + Math.max(0, Number(v.netStock || 0)),
      0
    );

    if (prod.netAvailableStock <= 0 && prod.status === 'active') {
      prod.status = 'passive';
    } else if (prod.netAvailableStock > 0 && prod.status === 'passive' && prod.salePrice > 0) {
      prod.status = 'active';
    }

    affectedProducts.set(prod.id, prod);
  }
}

/**
 * Pazaryerinden çekilen siparişleri mevcut siparişlerle uzlaştırır:
 * - Yeni (iptal edilmemiş) siparişlerde varyant bazlı rezerve stok düşer ve kritik stok kuralını uygular.
 * - Mevcut siparişlerin kargo takip no ve durumlarını (Created -> Shipped -> Delivered -> Cancelled) günceller.
 * - İptal edilen siparişlerin daha önce düşülmüş rezerve stoğunu geri iade eder.
 */
export function reconcilePulledOrdersAndStock(params: {
  tenantId: string;
  marketplace: MarketplaceType;
  pulledOrders: Partial<Order>[];
  orders: Order[];
  products: Product[];
  xmlSources: XmlSource[];
  logPrefix?: string;
}): {
  newOrdersCount: number;
  updatedOrdersCount: number;
  affectedProducts: Product[];
} {
  const {
    tenantId,
    marketplace,
    pulledOrders,
    orders,
    products,
    xmlSources,
    logPrefix = 'Otomatik'
  } = params;

  const mergedPulled = mergePackagesByOrderNumber(pulledOrders);
  const xmlSourcesById = new Map(
    xmlSources.filter((s) => s.tenantId === tenantId).map((s) => [s.id, s])
  );
  const affectedProducts = new Map<string, Product>();
  const channelLabel = marketplace === 'trendyol' ? 'Trendyol' : 'Hepsiburada';

  let newOrdersCount = 0;
  let updatedOrdersCount = 0;

  for (const po of mergedPulled) {
    const orderNumber = String(po.orderNumber || '').trim();
    if (!orderNumber) continue;

    const existing = orders.find(
      (o) =>
        o.tenantId === tenantId &&
        o.marketplace === marketplace &&
        o.orderNumber === orderNumber
    );

    if (existing) {
      let changed = false;
      const incomingStatus = po.status;

      if (incomingStatus === 'cancelled' && existing.status !== 'cancelled') {
        if (existing.stockDeducted) {
          adjustProductStockForItems({
            tenantId,
            items: existing.items || [],
            direction: 'release',
            products,
            xmlSourcesById,
            affectedProducts
          });
          existing.stockDeducted = false;
        }
        existing.status = 'cancelled';
        existing.crossSyncLog = `${channelLabel} siparişi iptal edildi -> Rezerve stok geri eklendi.`;
        changed = true;
      } else if (
        incomingStatus &&
        incomingStatus !== existing.status &&
        existing.status !== 'cancelled' &&
        ORDER_STATUS_RANK[incomingStatus] > ORDER_STATUS_RANK[existing.status]
      ) {
        existing.status = incomingStatus;
        changed = true;
      }

      if (po.cargoTrackingNumber && po.cargoTrackingNumber !== existing.cargoTrackingNumber) {
        existing.cargoTrackingNumber = po.cargoTrackingNumber;
        existing.cargoBarcode = po.cargoBarcode || po.cargoTrackingNumber;
        changed = true;
      }
      if (po.packageNumber && !existing.packageNumber) {
        existing.packageNumber = po.packageNumber;
        changed = true;
      }

      // Çoklu paketli siparişte sonradan eklenen ek paket kalemi varsa onu da ekle & düş
      if (existing.status !== 'cancelled' && Array.isArray(po.items) && po.items.length > 0) {
        const existingKeys = new Set(
          (existing.items || []).map((it) => `${it.sku}::${it.barcode}::${it.size || ''}`)
        );
        const extraItems = po.items.filter(
          (it) => !existingKeys.has(`${it.sku}::${it.barcode}::${it.size || ''}`)
        );
        if (extraItems.length > 0) {
          existing.items = [...(existing.items || []), ...extraItems];
          if (existing.stockDeducted) {
            adjustProductStockForItems({
              tenantId,
              items: extraItems,
              direction: 'deduct',
              products,
              xmlSourcesById,
              affectedProducts
            });
          }
          changed = true;
        }
      }

      if (changed) {
        updatedOrdersCount++;
      }
      continue;
    }

    const isCancelled = po.status === 'cancelled';
    newOrdersCount++;

    if (!isCancelled) {
      adjustProductStockForItems({
        tenantId,
        items: po.items || [],
        direction: 'deduct',
        products,
        xmlSourcesById,
        affectedProducts
      });
    }

    orders.unshift({
      id: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tenantId,
      orderNumber,
      packageNumber: po.packageNumber,
      marketplace,
      customerName: po.customerName || 'Müşteri',
      customerEmail: po.customerEmail || '',
      customerPhone: po.customerPhone || '',
      shippingAddress: po.shippingAddress || '',
      shippingCity: po.shippingCity || '',
      shippingDistrict: po.shippingDistrict || '',
      cargoCompany: po.cargoCompany || 'Aras Kargo Marketplace',
      cargoTrackingNumber: po.cargoTrackingNumber || '',
      cargoBarcode: po.cargoBarcode || orderNumber,
      totalAmount: po.totalAmount || 0,
      commissionAmount: Number(((po.totalAmount || 0) * 0.2).toFixed(2)),
      shippingCost: 65,
      status: po.status || 'ready_to_ship',
      invoiceStatus: 'unissued',
      labelPrinted: false,
      stockDeducted: !isCancelled,
      crossSyncLog: isCancelled
        ? `${channelLabel} iptal siparişi kaydedildi (stok düşülmedi).`
        : `${channelLabel} siparişi (${logPrefix}) çekildi -> Rezerve stok düşüldü ve pazaryerleri eşitlendi.`,
      items: po.items || [],
      orderDate: po.orderDate || new Date().toISOString()
    });
  }

  return {
    newOrdersCount,
    updatedOrdersCount,
    affectedProducts: Array.from(affectedProducts.values())
  };
}

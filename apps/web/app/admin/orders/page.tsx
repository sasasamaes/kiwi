// Copyright (c) 2026 Francisco Javier Campos Diaz. Todos los derechos reservados.
'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Package,
  Search,
  X,
  MapPin,
  Store,
  Bike,
  Wallet,
  ChevronLeft,
  ChevronRight,
  Navigation,
  Download,
  Share2,
} from 'lucide-react';
import { api, buildTrackingUrl, useTranslations, useSocket, playNotificationSound } from '@kiwi/ui';
import { useDeliveryZones } from '@kiwi/ui';
import { findDeliveryZone } from '@kiwi/types';
import { normalizeExportRange } from './export-range';
import { buildOrdersWorkbook } from './export-xlsx';
import { buildDriverCutReport } from './driver-cut';
import { zoneAutofillPrice } from './manual-order';
import { downloadPdf, renderMerchantInvoicePdf } from './merchant-invoice-pdf';
import { buildInvoiceWorkbook } from './export-invoice-xlsx';

interface AdminOrder {
  id: string;
  status: string;
  orderType: string;
  pickupAddress: string;
  deliveryAddress: string;
  pickupLat?: number | string | null;
  pickupLng?: number | string | null;
  deliveryLat?: number | string | null;
  deliveryLng?: number | string | null;
  deliveryZone?: string | null;
  distanceKm?: number | string | null;
  basePrice: number | string;
  commission: number | string;
  commissionRate?: number | string | null;
  driverPayout: number | string;
  totalAmount: number | string;
  isTest?: boolean;
  productsTotal?: number | string | null;
  cashTendered?: number | string | null;
  payment?: { method?: string | null; status?: string | null } | null;
  createdAt: string;
  assignedAt?: string | null;
  deliveredAt?: string | null;
  merchant?: { businessName?: string | null } | null;
  driver?: { fullName?: string | null } | null;
  customerName?: string | null;
  customerPhone?: string | null;
  items?: Array<{ name: string; quantity: number }>;
  pickupProofPhotoUrl?: string | null;
  deliveryProofPhotoUrl?: string | null;
}

const STATUS_COLOR: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/40 dark:text-yellow-300',
  driver_proposals: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  assigned: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  pending_acceptance: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  in_transit_to_pickup: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  picked_up: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300',
  in_transit_to_delivery:
    'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300',
  delivered: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  cancelled: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  no_driver: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
};

const PAGE_SIZE = 20;

// Destino para Maps/Waze: coordenadas cuando hay GPS, dirección escrita si no.
function mapsUrl(lat?: number | string | null, lng?: number | string | null, address?: string) {
  const coords =
    lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))
      ? `${lat},${lng}`
      : null;
  return coords
    ? `https://www.google.com/maps/dir/?api=1&destination=${coords}`
    : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address || '')}`;
}

function wazeUrl(lat?: number | string | null, lng?: number | string | null, address?: string) {
  const coords =
    lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))
      ? `${lat},${lng}`
      : null;
  return coords
    ? `https://waze.com/ul?ll=${coords}&navigate=yes`
    : `https://waze.com/ul?q=${encodeURIComponent(address || '')}&navigate=yes`;
}

/** Fecha local YYYY-MM-DD para los inputs date del export. */
function localDateStr(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export default function AdminOrders() {
  const { t } = useTranslations();
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<{
    revenue: number;
    platformFee: number;
    byStatus: Record<string, number>;
  } | null>(null);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [driverId, setDriverId] = useState('');
  const [drivers, setDrivers] = useState<Array<{ id: string; fullName: string }>>([]);
  const [merchants, setMerchants] = useState<Array<{ id: string; businessName: string }>>([]);
  const deliveryZones = useDeliveryZones();
  const [zones, setZones] = useState<any[]>([]);
  const [showManual, setShowManual] = useState(false);
  const [manualBusy, setManualBusy] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  // Corte de Kiwi para el desglose del precio (el backend cobra lo real;
  // esto es espejo). Se carga al abrir el modal manual.
  const [manualPct, setManualPct] = useState(15);
  // Pedido = atado a un comercio. Mandado = compra+entrega, con o sin
  // comercio (sin comercio cae al Mostrador KiWi, sin tocar crédito).
  const [manualKind, setManualKind] = useState<'pedido' | 'mandado'>('pedido');
  const [manualForm, setManualForm] = useState({
    merchantId: '',
    driverId: '',
    pickupAddress: '',
    deliveryAddress: '',
    deliveryZone: '',
    basePrice: '',
    status: 'delivered',
    customerName: '',
    customerPhone: '',
    packageDescription: '',
    deliveredAt: '',
  });
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AdminOrder | null>(null);
  const [copiedTrack, setCopiedTrack] = useState(false);
  // Reasignación admin: el aceptado no puede hacerlo y se pasa a otro.
  const [reassignTo, setReassignTo] = useState('');
  const [reassigning, setReassigning] = useState(false);
  // Cancelación de duplicados/trabados (ej. chofer con 20 en curso por
  // reintentos sin internet). Solo estados cancelables por transición.
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  // Avance manual de pedidos ajenos trabados (el admin salta actores y,
  // si hace falta, la foto — queda auditado en el log del servidor).
  const [advancing, setAdvancing] = useState(false);
  const [nextStatus, setNextStatus] = useState('');
  // Factura/resumen: comercio + rango de fechas → Excel con fórmulas.
  const [expMerchant, setExpMerchant] = useState('');
  const [expFrom, setExpFrom] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [expTo, setExpTo] = useState(() => localDateStr(new Date()));
  const [expStatus, setExpStatus] = useState('');
  const [expDriver, setExpDriver] = useState('');
  const [expIva, setExpIva] = useState(true);
  // Exports: por defecto sin pruebas (plata real). Con el check se incluyen
  // marcadas y con subtotal separado.
  const [expIncludeTest, setExpIncludeTest] = useState(false);
  // Filtro de la lista en pantalla: '' todos, 'only' solo test, 'exclude' reales.
  const [testFilter, setTestFilter] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportDone, setExportDone] = useState<string | null>(null);
  // Hub logístico en vivo: el backend emite order:new y order:statusChanged
  // al rol admin. En primera página sin filtros la lista se actualiza sola;
  // con filtros/paginación se acumula contador + feed con botón Recargar.
  interface LiveEvent {
    key: number;
    kind: 'new' | 'status';
    orderId: string;
    message: string;
    at: number;
  }
  const [liveEvents, setLiveEvents] = useState<LiveEvent[]>([]);
  const [pendingLive, setPendingLive] = useState(0);
  const liveKey = useRef(0);
  const listCtx = useRef({ page, filter, search, driverId, testFilter });
  useEffect(() => {
    listCtx.current = { page, filter, search, driverId, testFilter };
  });

  const STATUS_LABEL: Record<string, string> = {
    pending: t('webadmin1.aorders.status.pending'),
    driver_proposals: t('webadmin1.aorders.status.proposals'),
    assigned: t('webadmin1.aorders.status.assigned'),
    pending_acceptance: t('webadmin1.aorders.status.awaiting'),
    in_transit_to_pickup: t('webadmin1.aorders.status.toPickup'),
    picked_up: t('webadmin1.aorders.status.pickedUp'),
    in_transit_to_delivery: t('webadmin1.aorders.status.delivering'),
    delivered: t('webadmin1.aorders.status.delivered'),
    cancelled: t('webadmin1.aorders.status.cancelled'),
    no_driver: t('webadmin1.aorders.status.noDriver'),
  };

  const FILTERS = [
    { id: '', label: t('webadmin1.aorders.filters.all') },
    { id: 'pending', label: t('webadmin1.aorders.filters.pending') },
    { id: 'assigned', label: t('webadmin1.aorders.filters.assigned') },
    { id: 'in_transit_to_delivery', label: t('webadmin1.aorders.filters.delivering') },
    { id: 'delivered', label: t('webadmin1.aorders.filters.delivered') },
    { id: 'cancelled', label: t('webadmin1.aorders.filters.cancelled') },
  ];

  const NEXT_STATUS: Record<string, Array<{ id: string; label: string }>> = {
    pending: [
      { id: 'pending_acceptance', label: t('webadmin1.aorders.next.toAccept') },
      { id: 'no_driver', label: t('webadmin1.aorders.next.toNoDriver') },
    ],
    driver_proposals: [{ id: 'assigned', label: t('webadmin1.aorders.next.assignedContest') }],
    pending_acceptance: [
      { id: 'assigned', label: t('webadmin1.aorders.next.assigned') },
      { id: 'pending', label: t('webadmin1.aorders.next.toContest') },
    ],
    assigned: [{ id: 'in_transit_to_pickup', label: t('webadmin1.aorders.next.toPickup') }],
    in_transit_to_pickup: [{ id: 'picked_up', label: t('webadmin1.aorders.next.pickedUp') }],
    picked_up: [{ id: 'in_transit_to_delivery', label: t('webadmin1.aorders.next.toDeliver') }],
    in_transit_to_delivery: [{ id: 'delivered', label: t('webadmin1.aorders.next.delivered') }],
    no_driver: [{ id: 'pending', label: t('webadmin1.aorders.next.reopen') }],
  };

  const advanceSelected = async () => {
    if (!selected || !nextStatus || advancing) return;
    setAdvancing(true);
    setCancelError(null);
    try {
      await api.updateOrderStatus(selected.id, nextStatus);
      setSelected(null);
      setNextStatus('');
      await load(filter, search, page, driverId, testFilter);
    } catch (e: any) {
      setCancelError(e?.message || t('webadmin1.aorders.statusChangeError'));
    } finally {
      setAdvancing(false);
    }
  };

  // Cierre directo a entregado (cola trabada vieja ya entregada en la calle).
  const forceDeliverSelected = async () => {
    if (!selected || advancing) return;
    if (
      !window.confirm(
        t('webadmin1.aorders.confirmDeliver', {
          id: selected.id.slice(0, 8).toUpperCase(),
          biz: selected.merchant?.businessName ?? '',
        }),
      )
    ) {
      return;
    }
    setAdvancing(true);
    setCancelError(null);
    try {
      await api.updateOrderStatus(selected.id, 'delivered');
      setSelected(null);
      setNextStatus('');
      await load(filter, search, page, driverId, testFilter);
    } catch (e: any) {
      setCancelError(e?.message || t('webadmin1.aorders.markDeliveredError'));
    } finally {
      setAdvancing(false);
    }
  };

  const cancelSelected = async () => {
    if (!selected || cancelling) return;
    if (
      !window.confirm(
        t('webadmin1.aorders.confirmCancel', {
          id: selected.id.slice(0, 8).toUpperCase(),
          biz: selected.merchant?.businessName ?? '',
        }),
      )
    ) {
      return;
    }
    setCancelling(true);
    setCancelError(null);
    try {
      await api.updateOrderStatus(selected.id, 'cancelled');
      setSelected(null);
      await load(filter, search, page, driverId, testFilter);
    } catch (e: any) {
      setCancelError(e?.message || t('webadmin1.aorders.cancelError'));
    } finally {
      setCancelling(false);
    }
  };

  const reassignSelected = async () => {
    if (!selected || !reassignTo || reassigning) return;
    const target = drivers.find((d) => d.id === reassignTo);
    if (
      !window.confirm(
        t('webadmin1.aorders.confirmReassign', {
          id: selected.id.slice(0, 8).toUpperCase(),
          name: target?.fullName ?? '',
        }),
      )
    ) {
      return;
    }
    setReassigning(true);
    setCancelError(null);
    try {
      await api.reassignDriver(selected.id, reassignTo);
      setSelected(null);
      setReassignTo('');
      await load(filter, search, page, driverId, testFilter);
    } catch (e: any) {
      setCancelError(e?.message || t('webadmin1.aorders.reassignError'));
    } finally {
      setReassigning(false);
    }
  };
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(
    async (status: string, q: string, p: number, dId?: string, test?: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.getOrdersAdmin({
          take: PAGE_SIZE,
          skip: p * PAGE_SIZE,
          status: status || undefined,
          search: q.trim() || undefined,
          driverId: dId || undefined,
          test: test || undefined,
        });
        setOrders(Array.isArray(res?.items) ? res.items : []);
        setTotal(Number(res?.total ?? 0));
        setStats(res?.stats ?? null);
      } catch (e: any) {
        setError(e?.message || t('webadmin1.aorders.loadError'));
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => load(filter, search, page, driverId, testFilter), 400);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [filter, search, page, driverId, testFilter, load]);

  // Descarga el resumen del rango en Excel con fórmulas. Pagina de 100
  // hasta agotar el total. Por defecto sin pruebas (plata real); con el
  // check se incluyen marcadas.
  const fetchExportOrders = useCallback(async () => {
    const all: AdminOrder[] = [];
    const TAKE = 100;
    for (let skip = 0; ; skip += TAKE) {
      const res = await api.getOrdersAdmin({
        take: TAKE,
        skip,
        status: expStatus || undefined,
        from: expFrom || undefined,
        to: expTo || undefined,
        merchantId: expMerchant || undefined,
        driverId: expDriver || undefined,
        test: expIncludeTest ? undefined : 'exclude',
      });
      const items: AdminOrder[] = Array.isArray(res?.items) ? res.items : [];
      all.push(...items);
      if (items.length < TAKE || all.length >= Number(res?.total ?? 0)) break;
    }
    return all;
  }, [expStatus, expFrom, expTo, expMerchant, expDriver, expIncludeTest]);

  const exportExcel = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    setExportDone(null);
    try {
      const all = await fetchExportOrders();
      if (all.length === 0) {
        setExportError(t('webadmin1.aorders.exportEmpty'));
        return;
      }
      const bizName =
        merchants.find((m) => m.id === expMerchant)?.businessName ??
        t('webadmin1.aorders.exportMerchantAll');
      const bytes = await buildOrdersWorkbook({
        titleRows: [
          [t('webadmin1.aorders.exportMerchant'), bizName],
          [t('webadmin1.aorders.exportTitle'), `${expFrom || '…'} → ${expTo || '…'}`],
        ],
        headers: ['N°', 'Comercio', 'Cliente', 'Repartidor', 'Fecha', 'Hora', 'Estado'],
        testHeader: 'Test',
        totalRealLabel: 'TOTAL REALES',
        totalTestLabel: 'TOTAL TEST (no pagable)',
        moneyHeaders: {
          total: 'Total (₡)',
          fee: 'Comisión Kiwi 15% (₡)',
          iva: 'IVA 13% (₡)',
          net: 'Neto comercio (₡)',
        },
        rows: all.map((o) => {
          const dt = new Date(o.createdAt);
          return {
            merchant: o.merchant?.businessName ?? '',
            customer: (o as AdminOrder).customerName ?? '',
            driver: o.driver?.fullName ?? t('webadmin1.aorders.noDriver'),
            date: dt.toLocaleDateString('es-CR'),
            time: dt.toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit' }),
            status: STATUS_LABEL[o.status] ?? o.status,
            isTest: (o as AdminOrder).isTest === true,
            total: Math.round(Number(o.totalAmount ?? 0) || 0),
          };
        }),
        includeTest: expIncludeTest,
        includeIva: expIva,
      });
      const blob = new Blob([bytes as any], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kiwi-pedidos-${expFrom || 'inicio'}-${expTo || 'hoy'}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportDone(t('webadmin1.aorders.exportDone', { count: all.length }));
    } catch {
      setExportError(t('webadmin1.aorders.exportError'));
    } finally {
      setExporting(false);
    }
  }, [
    exporting,
    expFrom,
    expTo,
    expMerchant,
    expIva,
    merchants,
    t,
    fetchExportOrders,
    expIncludeTest,
  ]);

  // Corte del repartidor en PDF (vía ventana de impresión: Guardar como PDF).
  // Reusa los filtros de fecha/estado/chofer. Se paga el driverPayout tal cual
  // (el 15% de Kiwi ya viene rebajado de origen): sin IVA y sin mostrar comisión.
  const exportDriverPdf = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    setExportDone(null);
    try {
      const all = await fetchExportOrders();
      const trips = all.filter((o) => o.driver?.fullName);
      if (trips.length === 0) {
        setExportError(t('webadmin1.aorders.exportEmpty'));
        return;
      }
      const report = buildDriverCutReport(
        trips.map((o) => ({
          id: o.id,
          driverName: o.driver?.fullName ?? t('webadmin1.aorders.noDriver'),
          merchantName: o.merchant?.businessName ?? '',
          createdAt: o.createdAt,
          basePrice: o.basePrice ?? 0,
          driverPayout: o.driverPayout ?? 0,
          isTest: (o as AdminOrder).isTest === true,
        })),
      );
      const money = (n: number) => `₡${Math.round(n).toLocaleString('es-CR')}`;
      const sections = report.sections
        .map((sec) => {
          const rows = sec.rows
            .map((r, i) => {
              const dt = new Date(r.createdAt);
              return `<tr><td>${i + 1}</td><td>${dt.toLocaleDateString('es-CR')} ${dt.toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit' })}</td><td>${r.merchant}${r.isTest ? ' · TEST' : ''}</td><td style="text-align:right">${money(r.trip)}</td><td style="text-align:right"><b>${money(r.payable)}</b></td></tr>`;
            })
            .join('');
          const testLine =
            sec.testCount > 0
              ? `<tr><td colspan="3">Subtotal TEST (no pagable, ${sec.testCount})</td><td style="text-align:right"></td><td style="text-align:right">${money(sec.testTotal)}</td></tr>`
              : '';
          return `<h3>${sec.driver} · ${sec.realCount} viajes${sec.testCount > 0 ? ` + ${sec.testCount} test` : ''}</h3><table><thead><tr><th>N°</th><th>Fecha</th><th>Comercio</th><th style="text-align:right">Viaje</th><th style="text-align:right">A pagar</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td colspan="3">Subtotal ${sec.driver}</td><td style="text-align:right">${money(sec.tripTotal)}</td><td style="text-align:right"><b>${money(sec.payableTotal)}</b></td></tr>${testLine}</tfoot></table>`;
        })
        .join('');
      const footer = `<div style="margin-top:24px;border-top:2px solid #15803d;padding-top:12px;display:flex;align-items:center;gap:16px"><img src="/kiwi-ig-qr.png" style="width:110px;height:110px" alt="QR Instagram KiWi" /><div><p style="font-weight:bold;margin:0 0 4px">Escríbinos por WhatsApp · +506 8826 4007</p><p style="margin:0 0 4px">Seguinos en Instagram · @KIWI_CR_EXPRESS</p><p class="muted" style="margin:0">kiwicr.express · Nicoya, Guanacaste</p></div></div>`;
      const w = window.open('', '_blank', 'width=720');
      if (!w) return;
      w.document.write(
        `<html><head><title>Corte repartidor ${expFrom || 'inicio'} → ${expTo || 'hoy'}</title><style>body{font-family:sans-serif;padding:24px;color:#111}table{width:100%;border-collapse:collapse;margin:8px 0 20px}td,th{border-bottom:1px solid #ddd;padding:6px 4px;font-size:13px;text-align:left}tfoot td{font-weight:bold}h2{margin:0}h3{margin:20px 0 4px}.muted{color:#555;font-size:13px}</style></head><body><h2>Kiwi · Corte repartidor</h2><p class="muted">${expFrom || '…'} → ${expTo || '…'} · ${report.grandCount} viajes · <b>Total a pagar: ${money(report.grandPayable)}</b>${report.grandTest > 0 ? ` · TEST (no pagable): ${money(report.grandTest)}` : ''}</p>${sections}${footer}</body></html>`,
      );
      w.document.close();
      w.focus();
      // Esperar el QR antes de imprimir para que no salga en blanco.
      const imgs = Array.from(w.document.images ?? []);
      try {
        await Promise.all(
          imgs.map((img: HTMLImageElement) =>
            img.complete
              ? Promise.resolve()
              : new Promise<void>((res) => {
                  img.onload = () => res();
                  img.onerror = () => res();
                  setTimeout(res, 3000);
                }),
          ),
        );
      } catch {
        // sigue igual sin QR
      }
      w.print();
      setExportDone(t('webadmin1.aorders.exportDone', { count: trips.length }));
    } catch {
      setExportError(t('webadmin1.aorders.exportError'));
    } finally {
      setExporting(false);
    }
  }, [exporting, expFrom, expTo, t, fetchExportOrders]);

  // Factura para el comercio (PDF con marca): mismos filtros pero solo
  // entregados reales, sin Comisión Kiwi ni Neto comercio.
  const exportInvoicePdf = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    setExportDone(null);
    try {
      const all = await fetchExportOrders();
      const rows = all.filter((o) => o.status === 'delivered' && (o as AdminOrder).isTest !== true);
      if (rows.length === 0) {
        setExportError(t('webadmin1.aorders.exportEmpty'));
        return;
      }
      const bizName =
        merchants.find((m) => m.id === expMerchant)?.businessName ??
        t('webadmin1.aorders.exportMerchantAll');
      const bytes = await renderMerchantInvoicePdf({
        merchantName: bizName,
        from: expFrom || '',
        to: expTo || '',
        rows: rows.map((o) => {
          const dt = new Date(o.createdAt);
          return {
            date: dt.toLocaleDateString('es-CR'),
            merchant: o.merchant?.businessName ?? '',
            customer: (o as AdminOrder).customerName ?? '',
            total: Math.round(Number(o.totalAmount ?? 0) || 0),
          };
        }),
      });
      const safe = bizName
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .toLowerCase();
      downloadPdf(
        bytes,
        `factura-${safe || 'comercio'}-${expFrom || 'inicio'}-${expTo || 'hoy'}.pdf`,
      );
      setExportDone(t('webadmin1.aorders.exportDone', { count: rows.length }));
    } catch {
      setExportError(t('webadmin1.aorders.exportError'));
    } finally {
      setExporting(false);
    }
  }, [exporting, expFrom, expTo, expMerchant, merchants, t, fetchExportOrders]);

  // Factura para el comercio en Excel (sin Comisión Kiwi): Total cobrado,
  // Base gravada (Total/1.13) e IVA 13% (Total − Base) con fórmulas, para
  // que el comercio recalcule si cambia un precio. Solo entregados reales.
  const exportInvoiceXlsx = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    setExportDone(null);
    try {
      const all = await fetchExportOrders();
      const rows = all.filter((o) => o.status === 'delivered' && !(o as AdminOrder).isTest);
      if (rows.length === 0) {
        setExportError(t('webadmin1.aorders.exportEmpty'));
        return;
      }
      const bizName =
        merchants.find((m) => m.id === expMerchant)?.businessName ??
        t('webadmin1.aorders.exportMerchantAll');
      const bytes = await buildInvoiceWorkbook({
        titleRows: [
          [t('webadmin1.aorders.exportMerchant'), bizName],
          [t('webadmin1.aorders.exportTitle'), `${expFrom || '…'} → ${expTo || '…'}`],
        ],
        rows: rows.map((o) => {
          const dt = new Date(o.createdAt);
          return {
            date: dt.toLocaleDateString('es-CR'),
            merchant: o.merchant?.businessName ?? '',
            customer: (o as AdminOrder).customerName ?? '',
            total: Math.round(Number(o.totalAmount ?? 0) || 0),
          };
        }),
      });
      const blob = new Blob([bytes as any], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safe = bizName
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .toLowerCase();
      a.download = `factura-${safe || 'comercio'}-${expFrom || 'inicio'}-${expTo || 'hoy'}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportDone(t('webadmin1.aorders.exportDone', { count: rows.length }));
    } catch {
      setExportError(t('webadmin1.aorders.exportError'));
    } finally {
      setExporting(false);
    }
  }, [exporting, expFrom, expTo, expMerchant, merchants, t, fetchExportOrders]);

  // Factura Excel con datos del cliente (nombre + teléfono): mismos filtros
  // y fórmulas que Factura Excel, más columna Teléfono tras Cliente.
  const exportInvoiceCustomersXlsx = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    setExportDone(null);
    try {
      const all = await fetchExportOrders();
      const rows = all.filter((o) => o.status === 'delivered' && !(o as AdminOrder).isTest);
      if (rows.length === 0) {
        setExportError(t('webadmin1.aorders.exportEmpty'));
        return;
      }
      const bizName =
        merchants.find((m) => m.id === expMerchant)?.businessName ??
        t('webadmin1.aorders.exportMerchantAll');
      const bytes = await buildInvoiceWorkbook({
        titleRows: [
          [t('webadmin1.aorders.exportMerchant'), bizName],
          [t('webadmin1.aorders.exportTitle'), `${expFrom || '…'} → ${expTo || '…'}`],
        ],
        rows: rows.map((o) => {
          const dt = new Date(o.createdAt);
          return {
            date: dt.toLocaleDateString('es-CR'),
            merchant: o.merchant?.businessName ?? '',
            customer: (o as AdminOrder).customerName ?? '',
            customerPhone: (o as AdminOrder).customerPhone ?? '',
            total: Math.round(Number(o.totalAmount ?? 0) || 0),
          };
        }),
        withPhone: true,
      });
      const blob = new Blob([bytes as any], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safe = bizName
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .toLowerCase();
      a.download = `factura-clientes-${safe || 'comercio'}-${expFrom || 'inicio'}-${expTo || 'hoy'}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportDone(t('webadmin1.aorders.exportDone', { count: rows.length }));
    } catch {
      setExportError(t('webadmin1.aorders.exportError'));
    } finally {
      setExporting(false);
    }
  }, [exporting, expFrom, expTo, expMerchant, merchants, t, fetchExportOrders]);

  // Compartir el corte por WhatsApp / share nativo (texto resumen + detalle).
  // Igual que el PDF: se paga el driverPayout tal cual, sin IVA ni comisión visible.
  const shareDriverCut = useCallback(async () => {
    if (exporting) return;
    setExportError(null);
    try {
      const all = await fetchExportOrders();
      const trips = all.filter((o) => o.driver?.fullName);
      if (trips.length === 0) {
        setExportError(t('webadmin1.aorders.exportEmpty'));
        return;
      }
      const report = buildDriverCutReport(
        trips.map((o) => ({
          id: o.id,
          driverName: o.driver?.fullName ?? t('webadmin1.aorders.noDriver'),
          merchantName: o.merchant?.businessName ?? '',
          createdAt: o.createdAt,
          basePrice: o.basePrice ?? 0,
          driverPayout: o.driverPayout ?? 0,
          isTest: (o as AdminOrder).isTest === true,
        })),
      );
      const money = (n: number) => `₡${Math.round(n).toLocaleString('es-CR')}`;
      const lines = report.sections.flatMap((sec) => [
        `*${sec.driver}* — ${money(sec.payableTotal)}${sec.testCount > 0 ? ` (+${sec.testCount} test: ${money(sec.testTotal)})` : ''}`,
        ...sec.rows.map((r) => {
          const dt = new Date(r.createdAt);
          return `• ${dt.toLocaleDateString('es-CR')} ${r.merchant}${r.isTest ? ' [TEST]' : ''}: ${money(r.payable)}`;
        }),
      ]);
      const text =
        `Kiwi · Corte (${expFrom || '…'} → ${expTo || '…'})\n` +
        `${report.grandCount} viajes · A pagar: ${money(report.grandPayable)}${report.grandTest > 0 ? ` (TEST no pagable: ${money(report.grandTest)})` : ''}\n` +
        lines.join('\n');
      if (typeof navigator !== 'undefined' && 'share' in navigator) {
        await (window.navigator as any).share({ title: 'Kiwi · Corte repartidor', text });
        return;
      }
      await window.navigator.clipboard.writeText(text);
      setExportDone(t('webadmin1.aorders.exportDone', { count: trips.length }));
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
      try {
        await window.navigator.clipboard.writeText(
          `Kiwi corte ${expFrom || ''}→${expTo || ''}: ver PDF generado`,
        );
      } catch {
        setExportError(t('webadmin1.aorders.exportError'));
      }
    }
  }, [exporting, expFrom, expTo, t, fetchExportOrders]);

  useEffect(() => {
    api
      .getDriversAdminList()
      .then((res: any) => setDrivers(Array.isArray(res) ? res : []))
      .catch(() => setDrivers([]));
    api
      .getMerchantsAdmin?.()
      .then((res: any) => setMerchants(Array.isArray(res) ? res : []))
      .catch(() => setMerchants([]));
  }, []);

  const pushLive = useCallback((kind: 'new' | 'status', orderId: string, message: string) => {
    liveKey.current += 1;
    const evt: LiveEvent = { key: liveKey.current, kind, orderId, message, at: Date.now() };
    setLiveEvents((prev) => [evt, ...prev].slice(0, 15));
  }, []);

  const { isConnected, on } = useSocket({
    onOrderStatusChanged: useCallback(
      (data: any) => {
        const id = String(data?.orderId ?? data?.id ?? '');
        if (!id) return;
        pushLive(
          'status',
          id,
          String(data?.message ?? `${id.slice(0, 8).toUpperCase()}: ${data?.status ?? ''}`),
        );
        setOrders((prev) =>
          prev.map((o) =>
            o.id === id && data?.status ? { ...o, status: String(data.status) } : o,
          ),
        );
        setSelected((sel) =>
          sel && sel.id === id && data?.status ? { ...sel, status: String(data.status) } : sel,
        );
      },
      [pushLive],
    ),
  });

  // Altas del hub: canal propio admin:orderNew (cubre inmediatos,
  // programados y asignación directa sin tocar la semántica driver).
  const handleAdminNew = useCallback(
    (data: any) => {
      const id = String(data?.id ?? data?.orderId ?? '');
      if (!id) return;
      const msg = `#${id.slice(0, 8).toUpperCase()} · ${data?.merchantName ?? ''} → ${data?.deliveryAddress ?? ''} · ₡${Number(data?.totalAmount ?? 0).toLocaleString()}`;
      pushLive('new', id, msg);
      try {
        playNotificationSound('new_order');
      } catch {
        // sonido decorativo: nunca tumba el feed
      }
      const ctx = listCtx.current;
      if (ctx.page === 0 && !ctx.filter && !ctx.search && !ctx.driverId && !ctx.testFilter) {
        setOrders((prev) => {
          if (prev.some((o) => o.id === id)) return prev;
          const row: AdminOrder = {
            id,
            status: String(data?.status ?? 'pending'),
            orderType: String(data?.orderType ?? 'immediate'),
            pickupAddress: String(data?.pickupAddress ?? ''),
            deliveryAddress: String(data?.deliveryAddress ?? ''),
            deliveryZone: data?.deliveryZone ?? null,
            distanceKm: data?.distanceKm ?? null,
            basePrice: Number(data?.totalAmount ?? 0),
            commission: 0,
            commissionRate: null,
            driverPayout: data?.driverPayout ?? 0,
            totalAmount: Number(data?.totalAmount ?? 0),
            productsTotal: null,
            cashTendered: null,
            payment: null,
            createdAt: data?.createdAt ?? new Date().toISOString(),
            merchant: data?.merchantName ? { businessName: data.merchantName } : null,
            driver: null,
            items: [],
          };
          return [row, ...prev].slice(0, PAGE_SIZE);
        });
        setTotal((n) => n + 1);
      } else {
        setPendingLive((n) => n + 1);
      }
    },
    [pushLive],
  );

  useEffect(() => {
    const off = on('admin:orderNew', handleAdminNew);
    return off;
  }, [on, handleAdminNew]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-display font-bold text-surface-800 dark:text-surface-100">
          <Package className="h-6 w-6" /> {t('webadmin1.aorders.title')}
        </h1>
        <p className="text-sm text-surface-500 dark:text-surface-400">
          {t('webadmin1.aorders.subtitle', {
            total,
            revenue: Number(stats?.revenue ?? 0).toLocaleString(),
            fee: Number(stats?.platformFee ?? 0).toLocaleString(),
          })}
        </p>
        <p className="mt-1 flex items-center gap-1.5 text-xs" aria-live="polite">
          <span
            className={`inline-block h-2 w-2 rounded-full ${isConnected ? 'bg-green-500' : 'bg-surface-300 dark:bg-surface-600'}`}
          />
          <span className="text-surface-500 dark:text-surface-400">
            {isConnected ? t('webadmin1.aorders.liveOn') : t('webadmin1.aorders.liveOff')}
          </span>
        </p>
      </div>

      <button
        type="button"
        onClick={() => {
          setManualError(null);
          api
            .getDriverCommissionPct()
            .then((p) => setManualPct(p))
            .catch(() => setManualPct(15));
          setShowManual(true);
        }}
        className="inline-flex items-center gap-2 rounded-xl bg-kiwi-700 px-4 py-2.5 text-sm font-semibold text-white"
      >
        + Crear pedido manual
      </button>

      {/* Hub en vivo: últimos eventos + aviso cuando hay nuevos fuera de vista */}
      {pendingLive > 0 && (
        <button
          onClick={() => {
            setPendingLive(0);
            setPage(0);
            setFilter('');
            setSearch('');
            setDriverId('');
            setTestFilter('');
            load('', '', 0);
          }}
          className="w-full rounded-xl bg-kiwi-700 px-4 py-2.5 text-sm font-semibold text-white"
        >
          {t('webadmin1.aorders.liveRefresh', { count: pendingLive })}
        </button>
      )}
      {liveEvents.length > 0 && (
        <div className="rounded-2xl bg-white dark:bg-surface-800 border border-surface-200/60 dark:border-white/[0.06] p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-surface-500 dark:text-surface-400">
            {t('webadmin1.aorders.liveFeed')}
          </p>
          <ul className="max-h-36 space-y-1 overflow-y-auto" aria-live="polite">
            {liveEvents.map((e) => (
              <li key={e.key} className="flex items-center gap-2 text-xs">
                <span>{e.kind === 'new' ? '🆕' : '🔄'}</span>
                <span className="min-w-0 flex-1 truncate text-surface-700 dark:text-surface-300">
                  {e.message}
                </span>
                <span className="shrink-0 text-surface-400">
                  {new Date(e.at).toLocaleTimeString('es-CR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Filtros */}
      <div className="flex flex-col gap-3">
        <div className="flex gap-2 overflow-x-auto pb-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => {
                setFilter(f.id);
                setPage(0);
              }}
              className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                filter === f.id
                  ? 'bg-kiwi-700 text-white'
                  : 'bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-400'
              }`}
            >
              {f.label}
              {f.id !== '' && stats ? ` (${stats.byStatus[f.id] ?? 0})` : ''}
            </button>
          ))}
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {[
            { id: '', label: 'Todos' },
            { id: 'exclude', label: 'Reales' },
            { id: 'only', label: '🧪 Solo test' },
          ].map((f) => (
            <button
              key={f.id}
              onClick={() => {
                setTestFilter(f.id);
                setPage(0);
              }}
              className={`whitespace-nowrap rounded-full px-4 py-2 text-xs font-medium transition-colors ${
                testFilter === f.id
                  ? 'bg-gold-500 text-white'
                  : 'bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-400'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-surface-500 dark:text-surface-400" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder={t('webadmin1.aorders.searchPh')}
            className="w-full rounded-xl border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-800 pl-10 pr-4 py-2.5 text-sm"
          />
        </div>
        <div>
          <label
            htmlFor="driver-filter"
            className="mb-1 block text-xs font-medium text-surface-600 dark:text-surface-400"
          >
            {t('webadmin1.aorders.driverFilter')}
          </label>
          <select
            id="driver-filter"
            value={driverId}
            onChange={(e) => {
              setDriverId(e.target.value);
              setPage(0);
            }}
            className="min-h-[44px] w-full rounded-xl border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-800 px-3 text-sm"
          >
            <option value="">{t('webadmin1.aorders.driverAll')}</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.fullName}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-600">
          {error}
        </div>
      )}

      {/* Factura / resumen por fechas */}
      <div className="rounded-2xl bg-white dark:bg-surface-800 border border-surface-200/60 dark:border-white/[0.06] shadow-soft dark:shadow-dark p-4">
        <p className="mb-3 text-sm font-semibold text-surface-800 dark:text-surface-100">
          {t('webadmin1.aorders.exportTitle')}
        </p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="col-span-2 sm:col-span-1">
            <label
              htmlFor="exp-merchant"
              className="mb-1 block text-xs font-medium text-surface-600 dark:text-surface-400"
            >
              {t('webadmin1.aorders.exportMerchant')}
            </label>
            <select
              id="exp-merchant"
              value={expMerchant}
              onChange={(e) => setExpMerchant(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-800 px-3 text-sm"
            >
              <option value="">{t('webadmin1.aorders.exportMerchantAll')}</option>
              {merchants.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.businessName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="exp-from"
              className="mb-1 block text-xs font-medium text-surface-600 dark:text-surface-400"
            >
              {t('webadmin1.aorders.exportFrom')}
            </label>
            <input
              id="exp-from"
              type="date"
              value={expFrom}
              onChange={(e) => {
                // Auto-corrige rango invertido: intercambia las fechas solas.
                const [from, to] = normalizeExportRange(e.target.value, expTo);
                setExpFrom(from);
                setExpTo(to);
              }}
              className="min-h-[44px] w-full rounded-xl border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-800 px-3 text-sm"
            />
          </div>
          <div>
            <label
              htmlFor="exp-to"
              className="mb-1 block text-xs font-medium text-surface-600 dark:text-surface-400"
            >
              {t('webadmin1.aorders.exportTo')}
            </label>
            <input
              id="exp-to"
              type="date"
              value={expTo}
              onChange={(e) => {
                // Auto-corrige rango invertido: intercambia las fechas solas.
                const [from, to] = normalizeExportRange(expFrom, e.target.value);
                setExpFrom(from);
                setExpTo(to);
              }}
              className="min-h-[44px] w-full rounded-xl border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-800 px-3 text-sm"
            />
          </div>
          <div>
            <label
              htmlFor="exp-status"
              className="mb-1 block text-xs font-medium text-surface-600 dark:text-surface-400"
            >
              {t('webadmin1.aorders.exportStatus')}
            </label>
            <select
              id="exp-status"
              value={expStatus}
              onChange={(e) => setExpStatus(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-800 px-3 text-sm"
            >
              {FILTERS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label
              htmlFor="exp-driver"
              className="mb-1 block text-xs font-medium text-surface-600 dark:text-surface-400"
            >
              {t('webadmin1.aorders.exportDriver')}
            </label>
            <select
              id="exp-driver"
              value={expDriver}
              onChange={(e) => setExpDriver(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-800 px-3 text-sm"
            >
              <option value="">{t('webadmin1.aorders.driverAll')}</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.fullName}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-surface-200 px-4 py-2.5 text-sm font-semibold dark:border-surface-700">
            <input
              type="checkbox"
              checked={expIva}
              onChange={(e) => setExpIva(e.target.checked)}
              className="h-4 w-4 accent-kiwi-700"
            />
            Incluir IVA 13%
          </label>
          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-surface-200 px-4 py-2.5 text-sm font-semibold dark:border-surface-700">
            <input
              type="checkbox"
              checked={expIncludeTest}
              onChange={(e) => setExpIncludeTest(e.target.checked)}
              className="h-4 w-4 accent-kiwi-700"
            />
            Incluir pedidos TEST
          </label>
          <button
            type="button"
            onClick={() => void exportExcel()}
            disabled={exporting}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-kiwi-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
          >
            <Download className="h-4 w-4" />
            {exporting ? t('webadmin1.aorders.exporting') : t('webadmin1.aorders.exportCta')}
          </button>
          <button
            type="button"
            onClick={() => void exportDriverPdf()}
            disabled={exporting}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-surface-800 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60 dark:bg-white dark:text-surface-900"
          >
            <Download className="h-4 w-4" />
            {t('webadmin1.aorders.exportDriverCut')}
          </button>
          <button
            type="button"
            onClick={() => void exportInvoicePdf()}
            disabled={exporting}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gold-500 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60"
          >
            <Download className="h-4 w-4" />
            {t('webadmin1.aorders.exportInvoiceCta')}
          </button>
          <button
            type="button"
            onClick={() => void exportInvoiceXlsx()}
            disabled={exporting}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-kiwi-700 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60"
          >
            <Download className="h-4 w-4" />
            {t('webadmin1.aorders.exportInvoiceXlsxCta')}
          </button>
          <button
            type="button"
            onClick={() => void exportInvoiceCustomersXlsx()}
            disabled={exporting}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60"
          >
            <Download className="h-4 w-4" />
            {t('webadmin1.aorders.exportInvoiceCustomersXlsxCta')}
          </button>
          <button
            type="button"
            onClick={() => void shareDriverCut()}
            disabled={exporting}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-surface-200 px-4 py-2.5 text-sm font-semibold dark:border-surface-700"
          >
            <Share2 className="h-4 w-4" />
            Compartir
          </button>
          {exportError && <p className="text-sm text-red-600">{exportError}</p>}
          {exportDone && <p className="text-sm text-green-700 dark:text-green-400">{exportDone}</p>}
        </div>
      </div>

      {/* Lista */}
      {loading ? (
        <div className="space-y-3">
          {[...Array(5)].map((_, i) => (
            <div
              key={i}
              className="h-24 animate-pulse rounded-2xl bg-surface-200 dark:bg-surface-800"
            />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-surface-800 border border-surface-200/60 dark:border-white/[0.06] shadow-soft dark:shadow-dark p-8 text-center">
          <Package className="h-10 w-10 mx-auto mb-2 text-surface-300" />
          <p className="text-sm text-surface-500">{t('webadmin1.aorders.empty')}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {orders.map((o, i) => (
            <motion.button
              key={o.id}
              onClick={() => {
                setSelected(o);
                setReassignTo('');
                setCopiedTrack(false);
              }}
              className="flex w-full items-center gap-3 rounded-2xl bg-white dark:bg-surface-800 border border-surface-200/60 dark:border-white/[0.06] shadow-soft dark:shadow-dark p-4 text-left"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i * 0.03, 0.3) }}
              whileTap={{ scale: 0.99 }}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-surface-500 dark:text-surface-400">
                    #{o.id.slice(0, 8).toUpperCase()}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_COLOR[o.status] ?? 'bg-surface-100 text-surface-500'}`}
                  >
                    {STATUS_LABEL[o.status] ?? o.status}
                  </span>
                  {(o as AdminOrder).isTest === true && (
                    <span className="rounded-full px-2.5 py-0.5 text-xs font-medium bg-gold-100 text-gold-800 dark:bg-gold-900/40 dark:text-gold-200">
                      🧪 TEST
                    </span>
                  )}
                  <span className="text-xs text-surface-400 dark:text-surface-500">
                    {new Date(o.createdAt).toLocaleString('es-CR', {
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <p className="mt-1 truncate text-sm font-medium text-surface-800 dark:text-surface-100">
                  {o.merchant?.businessName ?? '—'} → {o.deliveryAddress}
                </p>
                <p className="mt-0.5 truncate text-xs text-surface-500 dark:text-surface-400">
                  {o.driver?.fullName ?? t('webadmin1.aorders.noDriverAssigned')}
                  {' · '}
                  {(() => {
                    const m = o.payment?.method ?? null;
                    const label =
                      m === 'cash'
                        ? t('webadmin1.aorders.payCash')
                        : m === 'card'
                          ? t('webadmin1.aorders.payCard')
                          : m === 'sinpe'
                            ? t('webadmin1.aorders.paySinpe')
                            : m === 'crypto'
                              ? t('webadmin1.aorders.payCrypto')
                              : m === 'credit'
                                ? t('webadmin1.aorders.payCredit')
                                : t('webadmin1.aorders.payUnknown');
                    const st =
                      o.payment?.status === 'collected'
                        ? t('webadmin1.aorders.payDone')
                        : o.payment?.status
                          ? t('webadmin1.aorders.payPending')
                          : null;
                    return st ? `${label} (${st})` : label;
                  })()}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="font-bold text-surface-800 dark:text-surface-100">
                  ₡{Number(o.totalAmount).toLocaleString()}
                </p>
                <p className="text-xs text-kiwi-700">
                  {t('webadmin1.aorders.commissionShort', {
                    amount: Number(o.commission).toLocaleString(),
                  })}
                </p>
              </div>
            </motion.button>
          ))}
        </div>
      )}

      {/* Paginación */}
      {pages > 1 && (
        <div className="flex items-center justify-between">
          <button
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={page === 0}
            className="flex items-center gap-1 rounded-xl px-4 py-2 text-sm font-medium bg-surface-100 dark:bg-surface-800 disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" /> {t('webadmin1.aorders.prev')}
          </button>
          <span className="text-xs text-surface-500">
            {t('webadmin1.aorders.pageOf', { p: page + 1, pages })}
          </span>
          <button
            onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}
            disabled={page >= pages - 1}
            className="flex items-center gap-1 rounded-xl px-4 py-2 text-sm font-medium bg-surface-100 dark:bg-surface-800 disabled:opacity-40"
          >
            {t('webadmin1.aorders.nextPage')} <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Drawer detalle */}
      <AnimatePresence>
        {selected && (
          <motion.div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelected(null)}
          >
            <motion.div
              className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-surface-800 p-6"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 26 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-4 flex items-start justify-between">
                <div>
                  <p className="font-mono text-xs text-surface-500 dark:text-surface-400">
                    #{selected.id.slice(0, 8).toUpperCase()}
                  </p>
                  <span
                    className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_COLOR[selected.status] ?? ''}`}
                  >
                    {STATUS_LABEL[selected.status] ?? selected.status}
                  </span>
                  {(selected as AdminOrder).isTest === true && (
                    <span className="mt-1 ml-1 inline-block rounded-full px-2.5 py-0.5 text-xs font-medium bg-gold-100 text-gold-800 dark:bg-gold-900/40 dark:text-gold-200">
                      🧪 TEST — no cuenta en plata
                    </span>
                  )}
                </div>
                <button
                  onClick={() => setSelected(null)}
                  className="text-surface-500 dark:text-surface-400"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="space-y-3 text-sm">
                <p className="flex items-start gap-2">
                  <Store className="mt-0.5 h-4 w-4 shrink-0 text-kiwi-500" />
                  <span>
                    <b>{selected.merchant?.businessName ?? '—'}</b>
                    <br />
                    <span className="text-surface-500">{selected.pickupAddress}</span>
                    <br />
                    <span className="text-xs">
                      <a
                        href={mapsUrl(
                          selected.pickupLat,
                          selected.pickupLng,
                          selected.pickupAddress,
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-kiwi-700 dark:text-kiwi-300 hover:underline"
                      >
                        {t('webadmin1.aorders.openGmaps')}
                      </a>
                      <span aria-hidden className="mx-1.5 text-surface-300">
                        ·
                      </span>
                      <a
                        href={wazeUrl(
                          selected.pickupLat,
                          selected.pickupLng,
                          selected.pickupAddress,
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-kiwi-700 dark:text-kiwi-300 hover:underline"
                      >
                        {t('webadmin1.aorders.openWaze')}
                      </a>
                    </span>
                  </span>
                </p>
                <p className="flex items-start gap-2">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-gold-500" />
                  <span>
                    {selected.deliveryAddress}
                    {selected.deliveryZone && (
                      <span className="ml-2 rounded-full bg-kiwi-100 px-2 py-0.5 text-xs text-kiwi-700">
                        {findDeliveryZone(selected.deliveryZone)?.label ?? 'Zona desconocida'}
                      </span>
                    )}
                    {(selected.deliveryLat != null || selected.deliveryLng != null) && (
                      <span className="ml-2 text-xs text-surface-400">
                        GPS: {selected.deliveryLat ?? '—'}, {selected.deliveryLng ?? '—'}
                      </span>
                    )}
                    <br />
                    <span className="text-xs">
                      <a
                        href={mapsUrl(
                          selected.deliveryLat,
                          selected.deliveryLng,
                          selected.deliveryAddress,
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-kiwi-700 dark:text-kiwi-300 hover:underline"
                      >
                        {t('webadmin1.aorders.openGmaps')}
                      </a>
                      <span aria-hidden className="mx-1.5 text-surface-300">
                        ·
                      </span>
                      <a
                        href={wazeUrl(
                          selected.deliveryLat,
                          selected.deliveryLng,
                          selected.deliveryAddress,
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-kiwi-700 dark:text-kiwi-300 hover:underline"
                      >
                        {t('webadmin1.aorders.openWaze')}
                      </a>
                    </span>
                  </span>
                </p>
                <p className="flex items-center gap-2">
                  <Bike className="h-4 w-4 shrink-0 text-surface-500 dark:text-surface-400" />
                  {selected.driver?.fullName ?? t('webadmin1.aorders.noDriverAssigned')}
                </p>
                <div className="flex items-center gap-2 rounded-xl bg-kiwi-50 dark:bg-kiwi-900/30 px-3 py-2">
                  <Navigation className="h-4 w-4 shrink-0 text-kiwi-700" />
                  <a
                    href={buildTrackingUrl(selected.id)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-w-0 flex-1 truncate text-xs font-medium text-kiwi-700 dark:text-kiwi-300 hover:underline"
                  >
                    {t('webadmin1.aorders.liveTracking')}
                  </a>
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(buildTrackingUrl(selected.id));
                        setCopiedTrack(true);
                        setTimeout(() => setCopiedTrack(false), 2000);
                      } catch {
                        window.prompt(
                          t('webadmin1.aorders.copyPrompt'),
                          buildTrackingUrl(selected.id),
                        );
                      }
                    }}
                    className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-kiwi-700 dark:text-kiwi-300 hover:bg-kiwi-100 dark:hover:bg-kiwi-900/50"
                  >
                    {copiedTrack ? t('webadmin1.aorders.copied') : t('webadmin1.aorders.copy')}
                  </button>
                </div>
                {Array.isArray(selected.items) && selected.items.length > 0 && (
                  <div className="rounded-xl bg-surface-50 dark:bg-surface-700/50 p-3">
                    {selected.items.map((it, j) => (
                      <p key={j} className="text-xs">
                        {it.quantity}x {it.name}
                      </p>
                    ))}
                  </div>
                )}
                {(selected.pickupProofPhotoUrl || selected.deliveryProofPhotoUrl) && (
                  <div className="rounded-xl bg-surface-50 dark:bg-surface-700/50 p-3 space-y-3">
                    <p className="text-xs font-semibold text-surface-600 dark:text-surface-300">
                      {t('webadmin1.aorders.photoEvidence')}
                    </p>
                    {selected.pickupProofPhotoUrl && (
                      <div>
                        <p className="mb-1 text-xs text-surface-500">
                          {t('webadmin1.aorders.pickupPhotoLabel')}
                        </p>
                        <img
                          src={selected.pickupProofPhotoUrl}
                          alt={t('webadmin1.aorders.pickupPhotoAlt')}
                          className="rounded-xl w-full object-cover"
                        />
                      </div>
                    )}
                    {selected.deliveryProofPhotoUrl && (
                      <div>
                        <p className="mb-1 text-xs text-surface-500">
                          {t('webadmin1.aorders.deliveryPhotoLabel')}
                        </p>
                        <img
                          src={selected.deliveryProofPhotoUrl}
                          alt={t('webadmin1.aorders.deliveryPhotoAlt')}
                          className="rounded-xl w-full object-cover"
                        />
                      </div>
                    )}
                  </div>
                )}
                <div className="rounded-xl bg-surface-50 dark:bg-surface-700/50 p-3 space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-surface-500">{t('webadmin1.aorders.payMethod')}</span>
                    <span className="font-semibold">
                      {(() => {
                        const m = selected.payment?.method;
                        const label =
                          m === 'cash'
                            ? t('webadmin1.aorders.payCash')
                            : m === 'onvopay_card'
                              ? t('webadmin1.aorders.payCard')
                              : m === 'onvopay_sinpe'
                                ? t('webadmin1.aorders.paySinpe')
                                : m === 'crypto'
                                  ? t('webadmin1.aorders.payCrypto')
                                  : m === 'credit'
                                    ? t('webadmin1.aorders.payCredit')
                                    : t('webadmin1.aorders.payUnknown');
                        const done = selected.payment?.status === 'completed';
                        return `${label} · ${done ? t('webadmin1.aorders.payDone') : t('webadmin1.aorders.payPending')}`;
                      })()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-surface-500">{t('webadmin1.aorders.productsStore')}</span>
                    <span className="font-mono">
                      ₡{Number(selected.productsTotal ?? 0).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-surface-500">{t('webadmin1.aorders.tripDriver')}</span>
                    <span className="font-mono">
                      ₡{Number(selected.driverPayout).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-surface-500">
                      {t('webadmin1.aorders.commission')}
                      {selected.commissionRate != null
                        ? ` (${Math.round(Number(selected.commissionRate) * 100)}%)`
                        : ''}
                    </span>
                    <span className="font-mono text-kiwi-700">
                      ₡{Number(selected.commission).toLocaleString()}
                    </span>
                  </div>
                  {selected.payment?.method === 'cash' && selected.cashTendered != null && (
                    <div className="flex justify-between">
                      <span className="text-surface-500">
                        {t('webadmin1.aorders.paidWith', {
                          amount: Number(selected.cashTendered).toLocaleString(),
                          change: Math.max(
                            0,
                            Number(selected.cashTendered) - Number(selected.totalAmount),
                          ).toLocaleString(),
                        })}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-surface-200 pt-1 text-sm font-bold">
                    <span>{t('webadmin1.aorders.total')}</span>
                    <span className="font-mono">
                      ₡{Number(selected.totalAmount).toLocaleString()}
                    </span>
                  </div>
                </div>
                <p className="flex items-center gap-2 text-xs text-surface-500 dark:text-surface-400">
                  <Wallet className="h-3 w-3" />
                  {t('webadmin1.aorders.createdAt', {
                    date: new Date(selected.createdAt).toLocaleString('es-CR'),
                  })}
                  {selected.deliveredAt
                    ? ` ${t('webadmin1.aorders.deliveredAt', {
                        date: new Date(selected.deliveredAt).toLocaleString('es-CR'),
                      })}`
                    : ''}
                </p>
                {selected.status !== 'delivered' && selected.status !== 'cancelled' && (
                  <div className="space-y-2">
                    {cancelError && <p className="mb-2 text-xs text-red-600">{cancelError}</p>}
                    {(NEXT_STATUS[selected.status] ?? []).length > 0 && (
                      <div className="flex gap-2">
                        <select
                          value={nextStatus}
                          onChange={(e) => setNextStatus(e.target.value)}
                          className="min-w-0 flex-1 rounded-xl border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-900 px-3 py-2.5 text-sm"
                        >
                          <option value="">{t('webadmin1.aorders.advanceTo')}</option>
                          {(NEXT_STATUS[selected.status] ?? []).map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                        <button
                          onClick={() => void advanceSelected()}
                          disabled={!nextStatus || advancing}
                          className="shrink-0 rounded-xl bg-kiwi-700 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                        >
                          {advancing
                            ? t('webadmin1.aorders.applying')
                            : t('webadmin1.aorders.apply')}
                        </button>
                      </div>
                    )}
                    {[
                      'assigned',
                      'pending_acceptance',
                      'in_transit_to_pickup',
                      'picked_up',
                      'in_transit_to_delivery',
                    ].includes(selected.status) && (
                      <div className="rounded-xl border border-surface-200 dark:border-surface-700 p-3">
                        <p className="mb-2 text-xs font-semibold text-surface-600 dark:text-surface-300">
                          {t('webadmin1.aorders.reassignTitle')}
                        </p>
                        <div className="flex gap-2">
                          <select
                            value={reassignTo}
                            onChange={(e) => setReassignTo(e.target.value)}
                            className="min-w-0 flex-1 rounded-xl border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-900 px-3 py-2.5 text-sm"
                          >
                            <option value="">{t('webadmin1.aorders.reassignPick')}</option>
                            {drivers
                              .filter((d) => d.id !== (selected as any).driverId)
                              .map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.fullName}
                                </option>
                              ))}
                          </select>
                          <button
                            onClick={() => void reassignSelected()}
                            disabled={!reassignTo || reassigning}
                            className="shrink-0 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                          >
                            {reassigning
                              ? t('webadmin1.aorders.reassigning')
                              : t('webadmin1.aorders.reassignCta')}
                          </button>
                        </div>
                      </div>
                    )}
                    <button
                      onClick={() => void forceDeliverSelected()}
                      disabled={advancing}
                      className="w-full rounded-xl bg-kiwi-700 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                    >
                      {advancing
                        ? t('webadmin1.aorders.marking')
                        : t('webadmin1.aorders.markDelivered')}
                    </button>
                    <button
                      onClick={() => void cancelSelected()}
                      disabled={cancelling}
                      className="w-full rounded-xl border border-red-300 px-4 py-2.5 text-sm font-bold text-red-600 disabled:opacity-50"
                    >
                      {cancelling
                        ? t('webadmin1.aorders.cancelling')
                        : t('webadmin1.aorders.cancelOrder')}
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {showManual && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowManual(false)}
        >
          <div
            className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-6 dark:bg-surface-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-display font-bold text-surface-800 dark:text-surface-100">
                Crear pedido manual
              </h2>
              <button onClick={() => setShowManual(false)} className="text-surface-500">
                <X className="h-5 w-5" />
              </button>
            </div>
            {manualError && <p className="mb-3 text-sm text-red-600">{manualError}</p>}
            <div
              className="mb-3 grid grid-cols-2 gap-2"
              role="group"
              aria-label="Tipo de pedido manual"
            >
              {(
                [
                  { id: 'pedido', label: 'Pedido' },
                  { id: 'mandado', label: 'Mandado' },
                ] as const
              ).map((k) => (
                <button
                  key={k.id}
                  type="button"
                  onClick={() => {
                    setManualKind(k.id);
                    setManualError(null);
                  }}
                  aria-pressed={manualKind === k.id}
                  className={`rounded-xl border px-3 py-2 text-sm font-bold transition-colors ${
                    manualKind === k.id
                      ? 'border-kiwi-700 bg-kiwi-700 text-white'
                      : 'border-surface-200 text-surface-600 dark:border-surface-700'
                  }`}
                >
                  {k.label}
                </button>
              ))}
            </div>
            <div className="space-y-3 text-sm">
              <label className="block">
                <span className="text-xs font-semibold text-surface-600">Comercio</span>
                <select
                  value={manualForm.merchantId}
                  onChange={(e) => setManualForm((f) => ({ ...f, merchantId: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-surface-200 px-3 py-2 dark:bg-surface-900"
                >
                  <option value="">
                    {manualKind === 'mandado' ? 'Sin comercio (mostrador)' : 'Seleccionar…'}
                  </option>
                  {merchants.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.businessName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-surface-600">
                  Repartidor (opcional)
                </span>
                <select
                  value={manualForm.driverId}
                  onChange={(e) => setManualForm((f) => ({ ...f, driverId: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-surface-200 px-3 py-2 dark:bg-surface-900"
                >
                  <option value="">Sin asignar</option>
                  {drivers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.fullName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-surface-600">
                  {manualKind === 'mandado' ? 'Lugar de compra' : 'Dirección de recogida'}
                </span>
                <input
                  value={manualForm.pickupAddress}
                  onChange={(e) => setManualForm((f) => ({ ...f, pickupAddress: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-surface-200 px-3 py-2 dark:bg-surface-900"
                />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-surface-600">
                  {manualKind === 'mandado' ? 'Lugar de entrega' : 'Dirección de entrega'}
                </span>
                <input
                  value={manualForm.deliveryAddress}
                  onChange={(e) =>
                    setManualForm((f) => ({ ...f, deliveryAddress: e.target.value }))
                  }
                  className="mt-1 w-full rounded-xl border border-surface-200 px-3 py-2 dark:bg-surface-900"
                />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-surface-600">Zona</span>
                <select
                  value={manualForm.deliveryZone}
                  onChange={(e) => {
                    const zoneId = e.target.value;
                    const zone = deliveryZones.find((z: any) => String(z.id) === zoneId);
                    // Precio de la zona automático (se puede ajustar a mano).
                    const auto = zoneAutofillPrice(zone ?? null);
                    setManualForm((f) => ({
                      ...f,
                      deliveryZone: zoneId,
                      ...(auto ? { basePrice: auto } : {}),
                    }));
                  }}
                  className="mt-1 w-full rounded-xl border border-surface-200 px-3 py-2 dark:bg-surface-900"
                >
                  <option value="">Sin zona</option>
                  {deliveryZones.map((z: any) => (
                    <option key={z.id} value={z.id}>
                      {z.label} — ₡{Math.round(Number(z.price ?? 0)).toLocaleString('es-CR')}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-surface-600">Precio del viaje</span>
                <input
                  type="number"
                  value={manualForm.basePrice}
                  onChange={(e) => setManualForm((f) => ({ ...f, basePrice: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-surface-200 px-3 py-2 dark:bg-surface-900"
                />
                {Number(manualForm.basePrice) > 0 && (
                  <span className="mt-1 block text-xs text-surface-500">
                    Repartidor: ₡
                    {Math.round(
                      Number(manualForm.basePrice) * (1 - manualPct / 100),
                    ).toLocaleString('es-CR')}{' '}
                    · Kiwi ({manualPct}%): ₡
                    {Math.round(Number(manualForm.basePrice) * (manualPct / 100)).toLocaleString(
                      'es-CR',
                    )}
                  </span>
                )}
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-surface-600">Estado final</span>
                <select
                  value={manualForm.status}
                  onChange={(e) => setManualForm((f) => ({ ...f, status: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-surface-200 px-3 py-2 dark:bg-surface-900"
                >
                  <option value="delivered">Entregado</option>
                  <option value="assigned">Asignado</option>
                  <option value="pending">Pendiente</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-surface-600">
                  Nombre del cliente (opcional)
                </span>
                <input
                  value={manualForm.customerName}
                  onChange={(e) => setManualForm((f) => ({ ...f, customerName: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-surface-200 px-3 py-2 dark:bg-surface-900"
                />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-surface-600">
                  Teléfono del cliente (opcional)
                </span>
                <input
                  value={manualForm.customerPhone}
                  onChange={(e) => setManualForm((f) => ({ ...f, customerPhone: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-surface-200 px-3 py-2 dark:bg-surface-900"
                />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-surface-600">
                  Qué se envía (opcional)
                </span>
                <input
                  value={manualForm.packageDescription}
                  onChange={(e) =>
                    setManualForm((f) => ({ ...f, packageDescription: e.target.value }))
                  }
                  className="mt-1 w-full rounded-xl border border-surface-200 px-3 py-2 dark:bg-surface-900"
                />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-surface-600">
                  Fecha de entrega (opcional)
                </span>
                <input
                  type="datetime-local"
                  value={manualForm.deliveredAt}
                  onChange={(e) => setManualForm((f) => ({ ...f, deliveredAt: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-surface-200 px-3 py-2 dark:bg-surface-900"
                />
              </label>
            </div>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                disabled={manualBusy}
                onClick={async () => {
                  setManualBusy(true);
                  setManualError(null);
                  try {
                    // Pedido exige comercio; mandado puede ir a mostrador.
                    if (manualKind === 'pedido' && !manualForm.merchantId) {
                      setManualError('Elegí el comercio');
                      return;
                    }
                    await api.createAdminOrder({
                      ...manualForm,
                      house: manualKind === 'mandado' && !manualForm.merchantId,
                      basePrice: Number(manualForm.basePrice),
                      driverId: manualForm.driverId || undefined,
                      deliveryZone: manualForm.deliveryZone || undefined,
                      deliveredAt: manualForm.deliveredAt
                        ? new Date(manualForm.deliveredAt).toISOString()
                        : undefined,
                    });
                    setShowManual(false);
                    setManualKind('pedido');
                    setManualForm({
                      merchantId: '',
                      driverId: '',
                      pickupAddress: '',
                      deliveryAddress: '',
                      deliveryZone: '',
                      basePrice: '',
                      status: 'delivered',
                      customerName: '',
                      customerPhone: '',
                      packageDescription: '',
                      deliveredAt: '',
                    });
                    await load(filter, search, page, driverId, testFilter);
                  } catch (e: any) {
                    setManualError(e?.message || 'No se pudo crear el pedido');
                  } finally {
                    setManualBusy(false);
                  }
                }}
                className="flex-1 rounded-xl bg-kiwi-700 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
              >
                {manualBusy ? 'Creando…' : 'Crear'}
              </button>
              <button
                type="button"
                onClick={() => setShowManual(false)}
                className="rounded-xl border border-surface-200 px-4 py-2.5 text-sm font-semibold text-surface-600"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import React, { useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  ImagePlus,
  Package,
  Pencil,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatCurrency } from '../lib/domain';
import {
  COMMON_MARKETPLACE_FIELDS,
  getCategorySchema,
  sanitizeAttributes,
} from '../lib/marketplaceCategories';
import {
  computeHumanStaggerIso,
  downloadMarketplaceTemplateXlsx,
  FB_MARKETPLACE_CATEGORIES,
} from '../lib/marketplaceImport';
import { triggerWorkerPublish } from '../lib/workerClient';
import { BulkXlsModal } from './BulkXlsModal';
import type {
  ProductImageRow,
  ProductRow,
  SocialAccountRow,
} from '../types/workspace';

interface MyProductsViewProps {
  userId: string;
  accessToken: string;
  workerUrl: string;
  products: ProductRow[];
  productImages: ProductImageRow[];
  accounts: SocialAccountRow[];
  onRefresh: () => Promise<void>;
  onGoToQueue: () => void;
  onGoToAccounts: () => void;
}

const CONDITION_OPTIONS = [
  { value: 'new', label: 'Baru' },
  { value: 'like_new', label: 'Bekas - Seperti Baru' },
  { value: 'used_good', label: 'Bekas - Baik' },
  { value: 'used_fair', label: 'Bekas - Cukup' },
] as const;

const CATEGORY_OPTIONS = FB_MARKETPLACE_CATEGORIES;

export const MyProductsView: React.FC<MyProductsViewProps> = ({
  userId,
  accessToken,
  workerUrl,
  products,
  productImages,
  accounts,
  onRefresh,
  onGoToQueue,
  onGoToAccounts,
}) => {
  const [showModal, setShowModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductRow | null>(null);

  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [condition, setCondition] = useState<ProductRow['condition']>('new');
  const [category, setCategory] = useState<string>(CATEGORY_OPTIONS[0]);
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [attributes, setAttributes] = useState<Record<string, string>>({});
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);

  const [showBulkModal, setShowBulkModal] = useState(false);
  const [pickAccountProduct, setPickAccountProduct] = useState<ProductRow | null>(null);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [scheduleAt, setScheduleAt] = useState('');
  const [staggerMinutes, setStaggerMinutes] = useState('10');
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  const activeCategorySchema = getCategorySchema(category);

  const openCreateModal = () => {
    setEditingProduct(null);
    setName('');
    setPrice('');
    setCondition('new');
    setCategory(CATEGORY_OPTIONS[0]);
    setLocation(accounts[0]?.location || '');
    setDescription('');
    setAttributes({});
    setImageUrls([]);
    setFeedback(null);
    setShowModal(true);
  };

  const openEditModal = (prod: ProductRow) => {
    setEditingProduct(prod);
    setName(prod.name);
    setPrice(String(prod.price));
    setCondition(prod.condition);
    setCategory(prod.category_name || CATEGORY_OPTIONS[0]);
    setLocation(prod.location || '');
    setDescription(prod.description || '');
    setAttributes(sanitizeAttributes(prod.attributes || {}));
    setImageUrls(
      productImages
        .filter((img) => img.product_id === prod.id)
        .map((img) => img.storage_url)
    );
    setFeedback(null);
    setShowModal(true);
  };

  const updateAttr = (key: string, val: string) => {
    setAttributes((prev) => ({ ...prev, [key]: val }));
  };

  const handleUploadPhotos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingPhoto(true);
    setFeedback(null);
    try {
      const nextUrls: string[] = [];
      for (const file of Array.from(files)) {
        const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
        const filePath = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const { error } = await supabase.storage
          .from('product-images')
          .upload(filePath, file, { upsert: false });
        if (error) throw error;
        const { data: pub } = supabase.storage.from('product-images').getPublicUrl(filePath);
        nextUrls.push(pub.publicUrl);
      }
      setImageUrls((prev) => [...prev, ...nextUrls]);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengunggah foto ke Supabase Storage.',
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFeedback({ type: 'error', text: 'Judul produk wajib diisi.' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const numericPrice = Math.max(0, Number(price || 0));
      const cleanAttributes = sanitizeAttributes(attributes);
      const payload = {
        owner_id: userId,
        sku: editingProduct?.sku || `PRD-${Date.now().toString(36).toUpperCase()}`,
        name: name.trim(),
        description: description.trim(),
        category_name: category,
        price: numericPrice,
        currency: 'IDR',
        condition,
        quantity: 1,
        location: location.trim(),
        attributes: cleanAttributes,
        status: 'active' as const,
      };

      let productId = editingProduct?.id;
      if (editingProduct) {
        const { error } = await supabase.from('products').update(payload).eq('id', editingProduct.id);
        if (error) throw error;
      } else {
        const { data: inserted, error } = await supabase
          .from('products')
          .insert(payload)
          .select('id')
          .single();
        if (error) throw error;
        productId = inserted.id;
      }

      if (productId) {
        await supabase.from('product_images').delete().eq('product_id', productId);
        if (imageUrls.length > 0) {
          await supabase.from('product_images').insert(
            imageUrls.map((url, idx) => ({
              owner_id: userId,
              product_id: productId!,
              storage_url: url,
              sort_order: idx,
              is_primary: idx === 0,
            }))
          );
        }
      }

      setShowModal(false);
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan produk.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProduct = async (prod: ProductRow) => {
    try {
      const { error } = await supabase.from('products').delete().eq('id', prod.id);
      if (error) throw error;
      setConfirmDeleteId(null);
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghapus produk.',
      });
    }
  };

  const executeAutoPublish = async (
    prod: ProductRow,
    targetAccounts: SocialAccountRow[],
    baseScheduleAt?: string,
    delayMenit = 10
  ) => {
    if (targetAccounts.length === 0) return;
    setPublishingId(prod.id);
    setFeedback(null);
    try {
      const baseIso = baseScheduleAt ? new Date(baseScheduleAt).toISOString() : new Date().toISOString();

      for (let i = 0; i < targetAccounts.length; i++) {
        const account = targetAccounts[i];
        const scheduledIso = computeHumanStaggerIso(baseIso, i, delayMenit);
        const isFuture = Date.parse(scheduledIso) > Date.now() + 15000;

        const { data: listing, error: listErr } = await supabase
          .from('listings')
          .insert({
            owner_id: userId,
            product_id: prod.id,
            account_id: account.id,
            title: prod.name,
            description: prod.description,
            price: prod.price,
            currency: prod.currency || 'IDR',
            location: prod.location || account.location || '',
            attributes: prod.attributes || {},
            publishing_mode: 'human_assisted',
            status: 'queued',
            metric_source: 'manually_recorded',
            worker_status_detail: isFuture
              ? `Terjadwal ${new Date(scheduledIso).toLocaleString('id-ID')}`
              : 'Menunggu antrean worker...',
          })
          .select('id')
          .single();

        if (listErr) throw listErr;

        const { data: job, error: jobErr } = await supabase
          .from('publishing_jobs')
          .insert({
            owner_id: userId,
            job_name: prod.name,
            listing_id: listing.id,
            account_id: account.id,
            product_id: prod.id,
            publishing_mode: 'human_assisted',
            scheduled_for: scheduledIso,
            status: 'pending',
            progress_step: isFuture ? 'Terjadwal' : 'Menunggu',
            requires_manual_action: false,
          })
          .select('id')
          .single();

        if (jobErr) throw jobErr;

        if (workerUrl && !isFuture) {
          await triggerWorkerPublish(workerUrl, accessToken, job.id);
        }
      }

      setPickAccountProduct(null);
      await onRefresh();
      onGoToQueue();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memulai upload otomatis.',
      });
    } finally {
      setPublishingId(null);
    }
  };

  const handleClickPublish = (prod: ProductRow) => {
    if (accounts.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Tambahkan minimal 1 Akun Facebook terlebih dahulu.',
      });
      onGoToAccounts();
      return;
    }
    const defaultActive = accounts.filter((a) => a.session_status === 'active').map((a) => a.id);
    setSelectedAccountIds(defaultActive.length > 0 ? defaultActive : [accounts[0].id]);
    setScheduleAt('');
    setStaggerMinutes('10');
    setPickAccountProduct(prod);
  };

  const toggleAccountSelection = (accId: string) => {
    setSelectedAccountIds((prev) =>
      prev.includes(accId) ? prev.filter((id) => id !== accId) : [...prev, accId]
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Produk Saya</h1>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => downloadMarketplaceTemplateXlsx(accounts)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            Template XLS
          </button>
          <button
            type="button"
            onClick={() => setShowBulkModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Import XLS
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            Tambah Produk
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs ${
            feedback.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-sky-200 bg-sky-50 text-sky-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {products.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center">
          <p className="text-sm font-semibold text-slate-900">Belum ada produk</p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Tambah Produk Pertama
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {products.map((prod) => {
            const imgs = productImages.filter((img) => img.product_id === prod.id);
            const primaryImg = imgs.find((i) => i.is_primary) || imgs[0];
            const schema = getCategorySchema(prod.category_name);
            const conditionLabel =
              CONDITION_OPTIONS.find((c) => c.value === prod.condition)?.label || prod.condition;
            const attrEntries = Object.entries(prod.attributes || {}).filter(
              ([k, v]) => Boolean(v) && k !== 'ketersediaan'
            );

            return (
              <div
                key={prod.id}
                className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white"
              >
                <div className="aspect-[4/3] w-full bg-slate-100 overflow-hidden flex items-center justify-center">
                  {primaryImg ? (
                    <img
                      src={primaryImg.storage_url}
                      alt={prod.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1.5 text-slate-400">
                      <Package className="h-7 w-7" />
                      <span className="text-xs">Tanpa foto</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-1 flex-col justify-between p-4 space-y-4">
                  <div className="space-y-1.5">
                    <h2 className="text-sm font-semibold text-slate-900 line-clamp-2">{prod.name}</h2>
                    <div className="font-mono text-base font-bold tabular-nums text-slate-900">
                      {formatCurrency(prod.price, prod.currency)}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                      {schema.supportsCondition && (
                        <>
                          <span>{conditionLabel}</span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span>{prod.category_name}</span>
                      {prod.location && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{prod.location}</span>
                        </>
                      )}
                    </div>
                    {attrEntries.length > 0 && (
                      <div className="text-[11px] text-slate-500 truncate">
                        {attrEntries
                          .slice(0, 4)
                          .map(([, val]) => val)
                          .join(' · ')}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2 border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      disabled={publishingId === prod.id}
                      onClick={() => handleClickPublish(prod)}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {publishingId === prod.id
                        ? 'Mengirim ke Antrean...'
                        : 'Upload Otomatis ke FB Marketplace'}
                    </button>

                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(prod)}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Pencil className="h-3 w-3" />
                        Edit
                      </button>

                      {confirmDeleteId === prod.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDeleteProduct(prod)}
                            className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                          >
                            Hapus
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Hapus ${prod.name}`}
                          onClick={() => setConfirmDeleteId(prod.id)}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-red-200 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Tambah / Edit Produk */}
      {showModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSaveProduct}
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {editingProduct ? 'Edit Produk' : 'Tambah Produk Baru'}
              </h2>
              <button
                type="button"
                aria-label="Tutup modal produk"
                onClick={() => setShowModal(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700">Foto Produk</label>
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-xs font-medium text-slate-700 hover:bg-slate-100">
                <ImagePlus className="h-4 w-4 text-slate-500" />
                <span>{uploadingPhoto ? 'Mengunggah foto...' : 'Pilih Foto dari Perangkat'}</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={uploadingPhoto}
                  onChange={(e) => handleUploadPhotos(e.target.files)}
                  className="hidden"
                />
              </label>

              {imageUrls.length > 0 && (
                <div className="grid grid-cols-4 gap-2 pt-1">
                  {imageUrls.map((url, idx) => (
                    <div key={url + idx} className="relative aspect-square overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                      <img src={url} alt={`Foto ${idx + 1}`} className="h-full w-full object-cover" />
                      <button
                        type="button"
                        aria-label="Hapus foto"
                        onClick={() => setImageUrls((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute right-1 top-1 rounded bg-slate-900/80 p-1 text-white hover:bg-red-600"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label htmlFor="prod-name" className="block text-xs font-medium text-slate-700">
                Judul Produk
              </label>
              <input
                id="prod-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: Kursi Kerja Ergonomis Hitam"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="prod-category" className="block text-xs font-medium text-slate-700">
                  Kategori Facebook
                </label>
                <select
                  id="prod-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                >
                  {CATEGORY_OPTIONS.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="prod-price" className="block text-xs font-medium text-slate-700">
                  Harga (Rp)
                </label>
                <input
                  id="prod-price"
                  type="number"
                  min={0}
                  required
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="1500000"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {activeCategorySchema.supportsCondition && (
                <div>
                  <label htmlFor="prod-condition" className="block text-xs font-medium text-slate-700">
                    Kondisi
                  </label>
                  <select
                    id="prod-condition"
                    value={condition}
                    onChange={(e) => setCondition(e.target.value as ProductRow['condition'])}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                  >
                    {CONDITION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className={activeCategorySchema.supportsCondition ? '' : 'sm:col-span-2'}>
                <label htmlFor="prod-location" className="block text-xs font-medium text-slate-700">
                  Lokasi Jualan
                </label>
                <input
                  id="prod-location"
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Contoh: Sidoarjo"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            {/* Field Spesifik Kategori FB Marketplace */}
            {activeCategorySchema.fields.length > 0 && (
              <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="text-xs font-semibold text-slate-800">
                  Detail {activeCategorySchema.category}
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {activeCategorySchema.fields.map((field) => (
                    <div key={field.key}>
                      <label
                        htmlFor={`attr-${field.key}`}
                        className="block text-xs font-medium text-slate-700"
                      >
                        {field.label}
                      </label>
                      {field.type === 'select' && field.options ? (
                        <select
                          id={`attr-${field.key}`}
                          value={attributes[field.key] || ''}
                          onChange={(e) => updateAttr(field.key, e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
                        >
                          <option value="">Pilih...</option>
                          {field.options.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id={`attr-${field.key}`}
                          type={field.type === 'number' ? 'number' : 'text'}
                          value={attributes[field.key] || ''}
                          onChange={(e) => updateAttr(field.key, e.target.value)}
                          placeholder={field.placeholder || ''}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Ketersediaan & Tag Produk */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {COMMON_MARKETPLACE_FIELDS.map((field) => (
                <div key={field.key}>
                  <label
                    htmlFor={`attr-common-${field.key}`}
                    className="block text-xs font-medium text-slate-700"
                  >
                    {field.label}
                  </label>
                  {field.type === 'select' && field.options ? (
                    <select
                      id={`attr-common-${field.key}`}
                      value={attributes[field.key] || ''}
                      onChange={(e) => updateAttr(field.key, e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
                    >
                      <option value="">Default FB</option>
                      {field.options.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={`attr-common-${field.key}`}
                      type="text"
                      value={attributes[field.key] || ''}
                      onChange={(e) => updateAttr(field.key, e.target.value)}
                      placeholder={field.placeholder || ''}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
                    />
                  )}
                </div>
              ))}
            </div>

            <div>
              <label htmlFor="prod-desc" className="block text-xs font-medium text-slate-700">
                Deskripsi Produk
              </label>
              <textarea
                id="prod-desc"
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Jelaskan kondisi barang, kelengkapan, dan cara transaksi..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving || uploadingPhoto}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan Produk'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Pilih Akun FB & Jadwal Upload */}
      {pickAccountProduct && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Upload ke FB Marketplace</h2>
              <button
                type="button"
                onClick={() => setPickAccountProduct(null)}
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs font-medium text-slate-800">{pickAccountProduct.name}</p>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-700">Akun Tujuan</div>
              <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2.5">
                {accounts.map((acc) => (
                  <label
                    key={acc.id}
                    className="flex cursor-pointer items-center justify-between rounded px-2 py-1.5 text-xs hover:bg-slate-50"
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={selectedAccountIds.includes(acc.id)}
                        onChange={() => toggleAccountSelection(acc.id)}
                        className="rounded border-slate-300"
                      />
                      <span className="font-medium text-slate-900">{acc.account_name}</span>
                    </span>
                    <span
                      className={`text-[11px] font-medium ${
                        acc.session_status === 'active' ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {acc.session_status === 'active' ? 'Terhubung' : 'Perlu Login'}
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="pub-schedule" className="block text-xs font-medium text-slate-700">
                  Jadwal (Opsional)
                </label>
                <input
                  id="pub-schedule"
                  type="datetime-local"
                  value={scheduleAt}
                  onChange={(e) => setScheduleAt(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="pub-stagger" className="block text-xs font-medium text-slate-700">
                  Jeda Antar Akun (Menit)
                </label>
                <input
                  id="pub-stagger"
                  type="number"
                  min={1}
                  value={staggerMinutes}
                  onChange={(e) => setStaggerMinutes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPickAccountProduct(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={publishingId === pickAccountProduct.id || selectedAccountIds.length === 0}
                onClick={() => {
                  const chosen = accounts.filter((a) => selectedAccountIds.includes(a.id));
                  executeAutoPublish(
                    pickAccountProduct,
                    chosen,
                    scheduleAt || undefined,
                    Math.max(1, Number(staggerMinutes || 10))
                  );
                }}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {scheduleAt ? 'Jadwalkan Upload' : 'Mulai Upload Otomatis'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showBulkModal && (
        <BulkXlsModal
          userId={userId}
          accessToken={accessToken}
          workerUrl={workerUrl}
          accounts={accounts}
          onClose={() => setShowBulkModal(false)}
          onSuccess={async () => {
            setShowBulkModal(false);
            await onRefresh();
            onGoToQueue();
          }}
        />
      )}
    </div>
  );
};

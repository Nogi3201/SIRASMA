import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCircle2, Clock, FileText, KeyRound, Layers, RefreshCw, Repeat, Shield, Users } from 'lucide-react';
import { Alert, Button, Card, SectionHeader, StatusBadge, fieldClass } from '../../components/ui.js';
import { useAuth } from '../../features/auth/AuthContext.js';
import { authService } from '../../services/auth.service.js';
import { groupsService } from '../../services/groups.service.js';
import { managementService, type Room } from '../../services/management.service.js';
import { notificationsService } from '../../services/notifications.service.js';
import { occupancyService } from '../../services/occupancy.service.js';
import { paymentsService, type Invoice } from '../../services/payments.service.js';
import { reservationsService, type Reservation } from '../../services/reservations.service.js';
import { waitingListService } from '../../services/waiting-list.service.js';

interface DormExtrasPanelProps {
  mode: 'USER' | 'STAFF' | 'ADMIN';
  onRefreshParent?: () => void;
}

export const DormExtrasPanel: React.FC<DormExtrasPanelProps> = ({ mode, onRefreshParent }) => {
  const { user } = useAuth();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Shared state
  const [rooms, setRooms] = useState<Room[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [sessions, setSessions] = useState<any[]>([]);
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmNewPassword: '' });

  // Group & Waiting List
  const [groups, setGroups] = useState<any[]>([]);
  const [invitations, setInvitations] = useState<any[]>([]);
  const [waitingEntries, setWaitingEntries] = useState<any[]>([]);
  const [inviteIdentifier, setInviteIdentifier] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [wlBuildingId, setWlBuildingId] = useState('');
  const [selectedRoomByTarget, setSelectedRoomByTarget] = useState<Record<string, string>>({});

  // Operations (Transfers, Extensions, History)
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [transfers, setTransfers] = useState<any[]>([]);
  const [extensions, setExtensions] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [transferForm, setTransferForm] = useState({ reservationId: '', targetRoomId: '', reason: '' });
  const [extForm, setExtForm] = useState({ reservationId: '', requestedEnd: '', reason: '' });

  // Payments extras (Manual transfer, Receipts, Refunds)
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [refunds, setRefunds] = useState<any[]>([]);
  const [manualInvoiceId, setManualInvoiceId] = useState('');
  const [manualRef, setManualRef] = useState('');
  const [receiptData, setReceiptData] = useState<any | null>(null);
  const [refundReasonByPayment, setRefundReasonByPayment] = useState<Record<string, string>>({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const isUser = mode === 'USER';
      const [roomList, notifRes, sessRes, groupRes, wlRes, trRes, exRes, histRes, refRes] = await Promise.all([
        managementService.rooms(false).catch(() => []),
        (isUser ? notificationsService.mine() : notificationsService.listAll()).catch(() => (isUser ? { items: [], unreadCount: 0 } : [])),
        authService.getSessions().catch(() => ({ data: [] })),
        (isUser ? groupsService.mine() : groupsService.all()).catch(() => (isUser ? { groups: [], invitations: [] } : [])),
        (isUser ? waitingListService.mine() : waitingListService.all()).catch(() => []),
        (isUser ? occupancyService.myTransfers() : occupancyService.listTransfers()).catch(() => []),
        (isUser ? occupancyService.myExtensions() : occupancyService.listExtensions()).catch(() => []),
        (isUser ? occupancyService.historyMine() : occupancyService.historyAll()).catch(() => []),
        paymentsService.listRefunds().catch(() => []),
      ]);

      setRooms(roomList);
      if (isUser) {
        const n = notifRes as { items: any[]; unreadCount: number };
        setNotifications(n.items ?? []);
        setUnreadCount(n.unreadCount ?? 0);
        const g = groupRes as { groups: any[]; invitations: any[] };
        setGroups(g.groups ?? []);
        setInvitations(g.invitations ?? []);
        const [myRes, myInv] = await Promise.all([
          reservationsService.mine().catch(() => []),
          paymentsService.myInvoices().catch(() => []),
        ]);
        setReservations(myRes);
        setInvoices(myInv);
      } else {
        setNotifications(Array.isArray(notifRes) ? notifRes : []);
        setGroups(Array.isArray(groupRes) ? groupRes : []);
        const allInv = await paymentsService.adminList().catch(() => []);
        setInvoices(allInv);
      }

      setSessions((sessRes as any)?.data ?? []);
      setWaitingEntries(Array.isArray(wlRes) ? wlRes : []);
      setTransfers(Array.isArray(trRes) ? trRes : []);
      setExtensions(Array.isArray(exRes) ? exRes : []);
      setHistory(Array.isArray(histRes) ? histRes : []);
      setRefunds(Array.isArray(refRes) ? refRes : []);
    } finally {
      setLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const runAction = async (fn: () => Promise<unknown>, successMsg: string) => {
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(successMsg);
      await loadAll();
      onRefreshParent?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operasi gagal diproses.');
    }
  };

  const handleManualUpload = async (file?: File) => {
    if (!file || !manualInvoiceId) return;
    const reader = new FileReader();
    reader.onload = async () => {
      await runAction(
        () => paymentsService.submitManual(manualInvoiceId, String(reader.result), manualRef || undefined),
        'Bukti transfer manual berhasil diunggah dan menunggu verifikasi staf.',
      );
    };
    reader.readAsDataURL(file);
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    await runAction(async () => {
      await authService.changePassword(pwForm.currentPassword, pwForm.newPassword, pwForm.confirmNewPassword);
      setPwForm({ currentPassword: '', newPassword: '', confirmNewPassword: '' });
    }, 'Password berhasil diubah. Silakan login ulang jika sesi diakhiri.');
  };

  const studentGender = mode === 'USER' ? user?.studentProfile?.gender : undefined;
  const genderRooms = studentGender
    ? rooms.filter((r) => {
        const policy = r.buildings.gender_policy;
        if (policy === 'MALE_ONLY') return studentGender === 'MALE';
        if (policy === 'FEMALE_ONLY') return studentGender === 'FEMALE';
        return true;
      })
    : rooms;
  const buildings = Array.from(new Map(genderRooms.map((r) => [r.buildings.id, r.buildings])).values());
  const availableRooms = genderRooms.filter((r) => r.status === 'AVAILABLE');
  const activeReservations = reservations.filter((r) => !['CANCELLED', 'EXPIRED', 'COMPLETED'].includes(r.status));
  const pendingManualPayments = invoices.flatMap((inv) =>
    (inv.payments ?? [])
      .filter((p) => p.method === 'BANK_TRANSFER_MANUAL' && p.status === 'PENDING')
      .map((p) => ({ ...p, invoiceNumber: inv.invoice_number, student: inv.reservations?.student_profiles })),
  );
  const succeededPayments = invoices.flatMap((inv) =>
    (inv.payments ?? [])
      .filter((p) => p.status === 'SUCCEEDED')
      .map((p) => ({ ...p, invoiceNumber: inv.invoice_number })),
  );

  return (
    <div className="space-y-8 pt-4">
      {notice && <Alert tone="success">{notice}</Alert>}
      {error && <Alert tone="error">{error}</Alert>}

      {/* TAHAP 3: KELOMPOK & WAITING LIST */}
      <section id="kelompok-waiting" className="scroll-mt-24 space-y-4">
        <SectionHeader
          title="Kelompok Mahasiswi & Waiting List"
          description="Pengelolaan kelompok kamar khusus putri (maks. 4 anggota) serta antrean waiting list dengan penawaran 72 jam."
          action={
            <Button size="sm" variant="secondary" loading={loading} onClick={() => void loadAll()}>
              <RefreshCw className="size-4" /> Segarkan
            </Button>
          }
        />

        <div className="grid gap-4 lg:grid-cols-2">
          {/* Kelompok Card */}
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 font-bold text-ink">
                <Users className="size-4 text-brand-700" /> Reservasi Kelompok Putri
              </h3>
              {mode === 'USER' && user?.studentProfile?.gender === 'FEMALE' && (
                <Button size="sm" onClick={() => void runAction(() => groupsService.create(), 'Kelompok baru berhasil dibuat.')}>
                  Buat Kelompok
                </Button>
              )}
            </div>

            {mode === 'USER' && user?.studentProfile?.gender !== 'FEMALE' && (
              <p className="text-xs text-muted">Fitur kelompok kamar hanya tersedia untuk mahasiswi (perempuan).</p>
            )}

            {mode === 'USER' && invitations.length > 0 && (
              <div className="space-y-2 rounded-xl bg-brand-50 p-3">
                <p className="text-xs font-bold text-brand-800">Undangan Masuk ({invitations.length})</p>
                {invitations.map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between gap-2 text-xs">
                    <span>Dari {inv.reservation_groups?.student_profiles?.full_name} ({inv.reservation_groups?.invitation_code})</span>
                    <div className="flex gap-1">
                      <Button size="sm" onClick={() => void runAction(() => groupsService.respondInvitation(inv.id, 'ACCEPT'), 'Berhasil bergabung ke kelompok.')}>Terima</Button>
                      <Button size="sm" variant="danger" onClick={() => void runAction(() => groupsService.respondInvitation(inv.id, 'REJECT'), 'Undangan ditolak.')}>Tolak</Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {mode === 'USER' && user?.studentProfile?.gender === 'FEMALE' && groups.length === 0 && (
              <div className="flex gap-2">
                <input
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value)}
                  placeholder="Kode undangan (misal GRP-XXXXXX)"
                  className={fieldClass}
                />
                <Button size="sm" variant="secondary" onClick={() => void runAction(() => groupsService.joinByCode(joinCode), 'Berhasil bergabung via kode.')}>
                  Gabung
                </Button>
              </div>
            )}

            {groups.map((g) => (
              <div key={g.id} className="rounded-xl border border-line p-3 space-y-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-ink">Kode: {g.invitation_code}</span>
                  <StatusBadge status={g.status} />
                </div>
                <p className="text-xs text-muted">
                  Ketua: {g.student_profiles?.full_name} · Anggota: {g.reservation_group_members?.length ?? 0}/4
                </p>
                <ul className="space-y-1 text-xs text-muted">
                  {(g.reservation_group_members ?? []).map((m: any) => (
                    <li key={m.id}>• {m.reservations?.student_profiles?.full_name} ({m.reservations?.student_profiles?.nim}) — {m.status}</li>
                  ))}
                </ul>
                {mode === 'USER' && g.status !== 'SUBMITTED' && g.status !== 'COMPLETED' && (
                  <div className="flex flex-wrap gap-2 pt-2">
                    <input
                      value={inviteIdentifier}
                      onChange={(e) => setInviteIdentifier(e.target.value)}
                      placeholder="NIM / email anggota"
                      className={fieldClass}
                    />
                    <Button size="sm" variant="secondary" onClick={() => void runAction(() => groupsService.invite(g.id, inviteIdentifier), 'Undangan dikirim.')}>
                      Undang
                    </Button>
                    <Button size="sm" onClick={() => void runAction(() => groupsService.submit(g.id), 'Kelompok diajukan ke staf asrama.')}>
                      Ajukan Kelompok
                    </Button>
                  </div>
                )}
                {mode !== 'USER' && g.status === 'SUBMITTED' && (
                  <div className="flex gap-2 pt-2">
                    <select
                      value={selectedRoomByTarget[g.id] ?? ''}
                      onChange={(e) => setSelectedRoomByTarget({ ...selectedRoomByTarget, [g.id]: e.target.value })}
                      className={fieldClass}
                    >
                      <option value="">Pilih kamar penempatan...</option>
                      {availableRooms.filter((r) => r.buildings.gender_policy !== 'MALE_ONLY').map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.buildings.name} · {r.room_number} (sisa {r.remainingCapacity ?? r.capacity})
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      onClick={() =>
                        selectedRoomByTarget[g.id] &&
                        void runAction(() => groupsService.assignRoom(g.id, selectedRoomByTarget[g.id]), 'Kamar kelompok berhasil ditempatkan.')
                      }
                    >
                      Tempatkan
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </Card>

          {/* Waiting List Card */}
          <Card className="p-5 space-y-4">
            <h3 className="flex items-center gap-2 font-bold text-ink">
              <Clock className="size-4 text-accent-600" /> Waiting List & Penawaran 72 Jam
            </h3>

            {mode === 'USER' && (
              <div className="flex gap-2">
                <select value={wlBuildingId} onChange={(e) => setWlBuildingId(e.target.value)} className={fieldClass}>
                  <option value="">Semua gedung sesuai gender</option>
                  {buildings.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
                <Button size="sm" onClick={() => void runAction(() => waitingListService.join(wlBuildingId || undefined), 'Berhasil masuk antrean waiting list.')}>
                  Daftar Antrean
                </Button>
              </div>
            )}

            {waitingEntries.length === 0 ? (
              <p className="text-xs text-muted">Belum ada data antrean waiting list.</p>
            ) : (
              <div className="space-y-2">
                {waitingEntries.map((entry) => {
                  const activeOffer = (entry.waiting_list_offers ?? []).find((o: any) => o.status === 'PENDING');
                  return (
                    <div key={entry.id} className="rounded-xl border border-line p-3 space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-ink">
                          Antrean #{entry.queue_number} — {entry.reservations?.student_profiles?.full_name || 'Saya'}
                        </span>
                        <StatusBadge status={entry.status} />
                      </div>
                      {activeOffer && (
                        <div className="rounded-lg bg-accent-50 p-2.5 space-y-1.5">
                          <p className="font-semibold text-accent-700">
                            Penawaran: {activeOffer.rooms?.buildings?.name} Kamar {activeOffer.rooms?.room_number}
                          </p>
                          <p className="text-muted">Batas konfirmasi 72 jam: {new Date(activeOffer.deadline_at).toLocaleString('id-ID')}</p>
                          {mode === 'USER' && (
                            <div className="flex gap-2 pt-1">
                              <Button size="sm" onClick={() => void runAction(() => waitingListService.respondOffer(activeOffer.id, 'ACCEPT'), 'Penawaran kamar diterima.')}>Terima</Button>
                              <Button size="sm" variant="danger" onClick={() => void runAction(() => waitingListService.respondOffer(activeOffer.id, 'REJECT'), 'Penawaran ditolak.')}>Tolak</Button>
                            </div>
                          )}
                        </div>
                      )}
                      {mode !== 'USER' && entry.status === 'WAITING' && (
                        <div className="flex gap-2">
                          <select
                            value={selectedRoomByTarget[entry.id] ?? ''}
                            onChange={(e) => setSelectedRoomByTarget({ ...selectedRoomByTarget, [entry.id]: e.target.value })}
                            className={fieldClass}
                          >
                            <option value="">Tawarkan kamar...</option>
                            {availableRooms.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.buildings.name} · {r.room_number} (sisa {r.remainingCapacity ?? r.capacity})
                              </option>
                            ))}
                          </select>
                          <Button
                            size="sm"
                            onClick={() =>
                              selectedRoomByTarget[entry.id] &&
                              void runAction(() => waitingListService.offerRoom(entry.id, selectedRoomByTarget[entry.id]), 'Penawaran 72 jam dikirim ke mahasiswa.')
                            }
                          >
                            Kirim Penawaran
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </section>

      {/* TAHAP 4: OPERASIONAL ASRAMA & PEMBAYARAN LANJUTAN */}
      <section id="operasional-lanjutan" className="scroll-mt-24 space-y-4">
        <SectionHeader
          title="Operasional Hunian, Transfer Manual, Kwitansi & Refund"
          description="Permintaan pindah kamar, perpanjangan hunian, riwayat penghuni, bukti transfer BNI manual, kwitansi, dan pengajuan refund."
        />

        <div className="grid gap-4 lg:grid-cols-2">
          {/* Pindah Kamar & Perpanjangan */}
          <Card className="p-5 space-y-4">
            <h3 className="flex items-center gap-2 font-bold text-ink">
              <Repeat className="size-4 text-brand-700" /> Pindah Kamar & Perpanjangan Hunian
            </h3>

            {mode === 'USER' && activeReservations.length > 0 && (
              <div className="space-y-3 border-b border-line pb-4">
                <div className="grid gap-2 sm:grid-cols-2">
                  <select value={transferForm.reservationId} onChange={(e) => setTransferForm({ ...transferForm, reservationId: e.target.value })} className={fieldClass}>
                    <option value="">Pilih reservasi untuk pindah...</option>
                    {activeReservations.map((r) => (
                      <option key={r.id} value={r.id}>{r.room_assignments?.[0]?.rooms?.room_number || r.id.slice(0, 8)}</option>
                    ))}
                  </select>
                  <select value={transferForm.targetRoomId} onChange={(e) => setTransferForm({ ...transferForm, targetRoomId: e.target.value })} className={fieldClass}>
                    <option value="">Kamar tujuan...</option>
                    {availableRooms.map((r) => (
                      <option key={r.id} value={r.id}>{r.buildings.name} · {r.room_number}</option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-2">
                  <input value={transferForm.reason} onChange={(e) => setTransferForm({ ...transferForm, reason: e.target.value })} placeholder="Alasan pindah kamar" className={fieldClass} />
                  <Button size="sm" onClick={() => void runAction(() => occupancyService.requestTransfer(transferForm.reservationId, transferForm.targetRoomId, transferForm.reason), 'Permintaan pindah kamar diajukan.')}>
                    Ajukan Pindah
                  </Button>
                </div>

                <div className="grid gap-2 sm:grid-cols-2 pt-2">
                  <select value={extForm.reservationId} onChange={(e) => setExtForm({ ...extForm, reservationId: e.target.value })} className={fieldClass}>
                    <option value="">Pilih reservasi untuk perpanjang...</option>
                    {activeReservations.map((r) => (
                      <option key={r.id} value={r.id}>{r.room_assignments?.[0]?.rooms?.room_number || r.id.slice(0, 8)}</option>
                    ))}
                  </select>
                  <input type="date" value={extForm.requestedEnd} onChange={(e) => setExtForm({ ...extForm, requestedEnd: e.target.value })} className={fieldClass} />
                </div>
                <div className="flex gap-2">
                  <input value={extForm.reason} onChange={(e) => setExtForm({ ...extForm, reason: e.target.value })} placeholder="Alasan perpanjangan hunian" className={fieldClass} />
                  <Button size="sm" variant="secondary" onClick={() => void runAction(() => occupancyService.requestExtension(extForm.reservationId, extForm.requestedEnd, extForm.reason), 'Perpanjangan hunian diajukan.')}>
                    Ajukan Perpanjangan
                  </Button>
                </div>
              </div>
            )}

            <div className="space-y-2 text-xs">
              <p className="font-bold text-ink">Daftar Pindah Kamar ({transfers.length})</p>
              {transfers.map((t) => (
                <div key={t.id} className="flex items-center justify-between gap-2 rounded-lg bg-canvas p-2.5">
                  <div>
                    <p className="font-semibold">{t.reservations?.student_profiles?.full_name || 'Saya'} → {t.rooms?.buildings?.name} {t.rooms?.room_number}</p>
                    <p className="text-muted">{t.reason}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge status={t.status} />
                    {mode !== 'USER' && t.status === 'PENDING' && (
                      <>
                        <Button size="sm" onClick={() => void runAction(() => occupancyService.reviewTransfer(t.id, 'APPROVED'), 'Pindah kamar disetujui.')}>Setujui</Button>
                        <Button size="sm" variant="danger" onClick={() => void runAction(() => occupancyService.reviewTransfer(t.id, 'REJECTED'), 'Pindah kamar ditolak.')}>Tolak</Button>
                      </>
                    )}
                  </div>
                </div>
              ))}

              <p className="pt-2 font-bold text-ink">Daftar Perpanjangan Hunian ({extensions.length})</p>
              {extensions.map((ex) => (
                <div key={ex.id} className="flex items-center justify-between gap-2 rounded-lg bg-canvas p-2.5">
                  <div>
                    <p className="font-semibold">{ex.reservations?.student_profiles?.full_name || 'Saya'} → s.d. {new Date(ex.requested_end).toLocaleDateString('id-ID')}</p>
                    <p className="text-muted">{ex.reason}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge status={ex.status} />
                    {mode !== 'USER' && ex.status === 'PENDING' && (
                      <>
                        <Button size="sm" onClick={() => void runAction(() => occupancyService.reviewExtension(ex.id, 'APPROVED'), 'Perpanjangan disetujui.')}>Setujui</Button>
                        <Button size="sm" variant="danger" onClick={() => void runAction(() => occupancyService.reviewExtension(ex.id, 'REJECTED'), 'Perpanjangan ditolak.')}>Tolak</Button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* Transfer Manual, Kwitansi & Refund */}
          <Card className="p-5 space-y-4">
            <h3 className="flex items-center gap-2 font-bold text-ink">
              <FileText className="size-4 text-accent-600" /> Transfer Manual BNI, Kwitansi & Refund
            </h3>

            {mode === 'USER' && (
              <div className="rounded-xl bg-brand-50 p-3 text-xs space-y-2">
                <p className="font-bold text-brand-900">Transfer Bank BNI: 000 271 5213 (a.n. Yayasan Pendidikan Bhakti Pos Indonesia)</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <select value={manualInvoiceId} onChange={(e) => setManualInvoiceId(e.target.value)} className={fieldClass}>
                    <option value="">Pilih tagihan...</option>
                    {invoices.filter((i) => i.status === 'ISSUED').map((i) => (
                      <option key={i.id} value={i.id}>{i.invoice_number} — Rp {Number(i.amount).toLocaleString('id-ID')}</option>
                    ))}
                  </select>
                  <input value={manualRef} onChange={(e) => setManualRef(e.target.value)} placeholder="No. Referensi Transfer (opsional)" className={fieldClass} />
                </div>
                <label className="inline-flex cursor-pointer items-center rounded-xl bg-brand-700 px-3 py-2 font-bold text-white">
                  <input type="file" className="sr-only" accept="image/jpeg,image/png,application/pdf" onChange={(e) => void handleManualUpload(e.target.files?.[0])} />
                  Unggah Bukti Transfer Manual
                </label>
              </div>
            )}

            {mode !== 'USER' && pendingManualPayments.length > 0 && (
              <div className="space-y-2 text-xs">
                <p className="font-bold text-ink">Verifikasi Transfer Manual ({pendingManualPayments.length})</p>
                {pendingManualPayments.map((p: any) => (
                  <div key={p.id} className="flex items-center justify-between gap-2 rounded-lg bg-canvas p-2.5">
                    <div>
                      <p className="font-semibold">{p.invoiceNumber} — {p.student?.full_name}</p>
                      <p className="text-muted">Rp {Number(p.amount).toLocaleString('id-ID')} · Ref: {p.provider_reference || '-'}</p>
                    </div>
                    <div className="flex gap-1.5">
                      <Button size="sm" onClick={() => void runAction(() => paymentsService.verifyManual(p.id, 'APPROVED'), 'Transfer manual disetujui & kwitansi terbit.')}>Verifikasi</Button>
                      <Button size="sm" variant="danger" onClick={() => void runAction(() => paymentsService.verifyManual(p.id, 'REJECTED', 'Bukti tidak valid'), 'Transfer manual ditolak.')}>Tolak</Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2 text-xs">
              <p className="font-bold text-ink">Kwitansi & Pengajuan Refund ({succeededPayments.length})</p>
              {succeededPayments.slice(0, 5).map((p: any) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-2.5">
                  <span>{p.invoiceNumber} · Rp {Number(p.amount).toLocaleString('id-ID')}</span>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="secondary" onClick={() => void paymentsService.getReceipt(p.id).then(setReceiptData)}>
                      Lihat Kwitansi
                    </Button>
                    {mode === 'USER' && (
                      <div className="flex gap-1">
                        <input
                          value={refundReasonByPayment[p.id] ?? ''}
                          onChange={(e) => setRefundReasonByPayment({ ...refundReasonByPayment, [p.id]: e.target.value })}
                          placeholder="Alasan refund"
                          className="rounded-lg border border-line px-2 py-1 text-xs"
                        />
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() =>
                            refundReasonByPayment[p.id] &&
                            void runAction(() => paymentsService.requestRefund(p.id, refundReasonByPayment[p.id]), 'Pengajuan refund dikirim.')
                          }
                        >
                          Refund
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {receiptData && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs space-y-1">
                  <div className="flex justify-between font-bold text-emerald-900">
                    <span>KWITANSI RESMI: {receiptData.receipt?.receipt_number}</span>
                    <button type="button" onClick={() => window.print()} className="underline">Cetak</button>
                  </div>
                  <p>Mahasiswa: {receiptData.payment?.invoices?.reservations?.student_profiles?.full_name} ({receiptData.payment?.invoices?.reservations?.student_profiles?.nim})</p>
                  <p>Nominal: Rp {Number(receiptData.payment?.amount ?? 0).toLocaleString('id-ID')} · Metode: {receiptData.payment?.method}</p>
                </div>
              )}

              {refunds.length > 0 && (
                <div className="pt-2 space-y-1.5">
                  <p className="font-bold text-ink">Daftar Refund ({refunds.length})</p>
                  {refunds.map((rf) => (
                    <div key={rf.id} className="flex items-center justify-between gap-2 rounded-lg bg-canvas p-2">
                      <span>Rp {Number(rf.amount).toLocaleString('id-ID')} — {rf.reason}</span>
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={rf.status} />
                        {mode !== 'USER' && rf.status === 'REQUESTED' && (
                          <Button size="sm" onClick={() => void runAction(() => paymentsService.processRefund(rf.id, 'SUCCEEDED'), 'Refund diselesaikan.')}>Selesaikan</Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* Riwayat Penghuni */}
        <Card className="p-5 space-y-3">
          <h3 className="flex items-center gap-2 font-bold text-ink">
            <Layers className="size-4 text-brand-700" /> Riwayat Penghuni Asrama ({history.length})
          </h3>
          {history.length === 0 ? (
            <p className="text-xs text-muted">Belum ada riwayat penempatan kamar.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
              {history.slice(0, 9).map((h) => (
                <div key={h.id} className="rounded-xl border border-line p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold">{h.rooms?.buildings?.name} · {h.rooms?.room_number}</span>
                    <StatusBadge status={h.status} />
                  </div>
                  <p className="text-muted">{h.reservations?.student_profiles?.full_name} ({h.reservations?.student_profiles?.nim})</p>
                  <p className="text-muted">Check-in: {h.check_ins ? new Date(h.check_ins.checked_in_at).toLocaleDateString('id-ID') : '-'}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </section>

      {/* TAHAP 5: NOTIFIKASI, SESI LOGIN, & UBAH PASSWORD */}
      <section id="akun-notifikasi" className="scroll-mt-24 space-y-4">
        <SectionHeader
          title="Notifikasi Sistem, Manajemen Sesi & Keamanan Akun"
          description="Pantau notifikasi sistem, kelola sesi login aktif, atau perbarui kata sandi Anda."
        />
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 font-bold text-ink">
                <Bell className="size-4 text-accent-600" /> Notifikasi {mode === 'USER' && unreadCount > 0 ? `(${unreadCount})` : ''}
              </h3>
              {mode === 'USER' && unreadCount > 0 && (
                <Button size="sm" variant="secondary" onClick={() => void runAction(() => notificationsService.markAllRead(), 'Semua notifikasi ditandai dibaca.')}>
                  Tandai semua
                </Button>
              )}
            </div>
            <div className="max-h-60 space-y-2 overflow-y-auto text-xs">
              {notifications.length === 0 ? (
                <p className="text-muted">Belum ada notifikasi.</p>
              ) : (
                notifications.slice(0, 15).map((n) => (
                  <div key={n.id} className="rounded-lg border border-line p-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-ink">{n.title || n.channel}</span>
                      <StatusBadge status={n.status} />
                    </div>
                    <p className="text-muted">{n.message}</p>
                    {mode === 'USER' && !n.is_read && (
                      <button type="button" onClick={() => void runAction(() => notificationsService.markRead(n.id), 'Notifikasi dibaca.')} className="text-brand-700 font-semibold underline">
                        Tandai dibaca
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="flex items-center gap-2 font-bold text-ink">
              <Shield className="size-4 text-brand-700" /> Sesi Login Aktif ({sessions.length})
            </h3>
            <div className="max-h-60 space-y-2 overflow-y-auto text-xs">
              {sessions.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-2 rounded-lg border border-line p-2.5">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{s.user_agent || 'Browser Session'}</p>
                    <p className="text-muted">IP: {s.ip_address || '-'} · {new Date(s.created_at).toLocaleDateString('id-ID')}</p>
                  </div>
                  <Button size="sm" variant="danger" onClick={() => void runAction(() => authService.revokeSession(s.id), 'Sesi dicabut.')}>
                    Cabut
                  </Button>
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="flex items-center gap-2 font-bold text-ink">
              <KeyRound className="size-4 text-brand-700" /> Ubah Password
            </h3>
            <form onSubmit={handleChangePassword} className="space-y-2.5">
              <input type="password" required placeholder="Password saat ini" value={pwForm.currentPassword} onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })} className={fieldClass} />
              <input type="password" required minLength={8} placeholder="Password baru" value={pwForm.newPassword} onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })} className={fieldClass} />
              <input type="password" required minLength={8} placeholder="Konfirmasi password baru" value={pwForm.confirmNewPassword} onChange={(e) => setPwForm({ ...pwForm, confirmNewPassword: e.target.value })} className={fieldClass} />
              <Button type="submit" size="sm">
                <CheckCircle2 className="size-4" /> Simpan Password
              </Button>
            </form>
          </Card>
        </div>
      </section>
    </div>
  );
};

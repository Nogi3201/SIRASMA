import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const EFFECTIVE_FROM = new Date('2026-01-01T00:00:00.000Z');

const FACILITIES = [
  { name: 'Kasur + Dipan 90x200', description: 'Kasur dan dipan ukuran 90 x 200 cm (3 set per kamar asrama)' },
  { name: 'Bantal + Selimut', description: 'Perlengkapan tidur bantal dan selimut' },
  { name: 'Kamar Mandi Dalam', description: 'Kamar mandi di setiap kamar' },
  { name: 'Lemari Pakaian', description: 'Lemari pakaian untuk masing-masing penghuni' },
  { name: 'Wifi Asrama', description: 'Akses internet Wi-Fi area asrama 24 jam' },
  { name: 'Keamanan 24 Jam', description: 'Keamanan kampus dan asrama 24/7' },
  { name: 'Dapur Kering / Pantry', description: 'Dapur kering di setiap lantai / pantry unit' },
  { name: 'Area Jemuran', description: 'Area jemuran pakaian bersama / opsional' },
  { name: 'Ruang Tamu', description: 'Ruang tamu bersama lantai 1 (Gandaria)' },
  { name: 'Ruang TV', description: 'Ruang TV lantai 2 (Gandaria)' },
  { name: 'Toilet + Water Heater', description: 'Kamar mandi dengan pemanas air (Deluxe Room)' },
  { name: 'Wastafel', description: 'Wastafel kamar (Deluxe Room)' },
  { name: 'Twin Bed', description: '2 tempat tidur terpisah kapasitas 2 orang (Deluxe Room)' },
];

async function upsertBuilding({ name, gender_policy, description, is_active = true }) {
  return prisma.buildings.upsert({
    where: { name },
    create: { name, gender_policy, description, is_active },
    update: { gender_policy, description, is_active },
  });
}

async function upsertRoom({ building_id, room_number, floor, room_type, capacity, status, description }) {
  return prisma.rooms.upsert({
    where: { building_id_room_number: { building_id, room_number } },
    create: { building_id, room_number, floor, room_type, capacity, status, description },
    update: { floor, room_type, capacity, description },
  });
}

async function ensureRoomRate({ room_id, amount, billing_cycle, occupancy_type, label }) {
  const existing = await prisma.room_rates.findFirst({
    where: { room_id, billing_cycle, occupancy_type, effective_until: null },
  });
  if (existing) {
    if (Number(existing.amount) !== amount || existing.label !== label) {
      await prisma.room_rates.update({
        where: { id: existing.id },
        data: { amount, label },
      });
    }
    return existing;
  }
  return prisma.room_rates.create({
    data: {
      room_id,
      amount,
      currency: 'IDR',
      billing_cycle,
      occupancy_type,
      label,
      effective_from: EFFECTIVE_FROM,
    },
  });
}

async function linkFacilities(roomId, items, facilityMap) {
  for (const { name, quantity, notes } of items) {
    const facility = facilityMap.get(name);
    if (!facility) continue;
    await prisma.room_facilities.upsert({
      where: { room_id_facility_id: { room_id: roomId, facility_id: facility.id } },
      create: { room_id: roomId, facility_id: facility.id, quantity, notes },
      update: { quantity, notes },
    });
  }
}

async function main() {
  console.log('[seed:ulbi] Seeding ULBI dormitory buildings, rooms, facilities, rates, and active period...');

  // 1. Facilities
  const facilityMap = new Map();
  for (const f of FACILITIES) {
    const row = await prisma.facilities.upsert({
      where: { name: f.name },
      create: f,
      update: { description: f.description },
    });
    facilityMap.set(f.name, row);
  }

  // 2. Buildings
  const anggrek = await upsertBuilding({
    name: 'Asrama Anggrek',
    gender_policy: 'FEMALE_ONLY',
    description:
      'Gedung 3 Lantai Khusus Wanita (Area Kampus ULBI Jl. Sariasih No. 54, Sarijadi, Bandung). 54 kamar (Lt. 2: 201-227, Lt. 3: 301-327), kapasitas 3 orang/kamar (162 orang). Biaya Rp 4.400.000/orang/11 bulan termasuk Listrik, Air Bersih, Wifi, Keamanan 24/7; tidak termasuk Makan & Laundry.',
  });

  const raflesia = await upsertBuilding({
    name: 'Asrama Raflesia',
    gender_policy: 'MALE_ONLY',
    description:
      'Gedung 3 Lantai Khusus Pria (Area Kampus ULBI Jl. Sariasih No. 54, Sarijadi, Bandung). 14 kamar (Lt. 2: 215-228), kapasitas 3 orang/kamar (42 orang). Biaya Rp 4.400.000/orang/11 bulan termasuk Listrik, Air Bersih, Wifi, Keamanan 24/7; tidak termasuk Makan & Laundry.',
  });

  const gandaria = await upsertBuilding({
    name: 'Guesthouse Gandaria',
    gender_policy: 'FEMALE_ONLY',
    description:
      'Bangunan 2 Lantai Khusus Puteri (Area Kampus ULBI Jl. Sariasih No. 54, Sarijadi, Bandung). Ringkasan PDF: 11 hunian aktif (44 orang); denah PDF menampilkan G-1 s.d. G-14 (G-5, G-6, G-7 tidak diarsir/non-aktif). Biaya 11 bulan termasuk Air Bersih, Wifi, Keamanan 24/7; tidak termasuk Listrik/Token, Makan, Laundry.',
  });

  const deluxe = await upsertBuilding({
    name: 'Deluxe Room ULBI',
    gender_policy: 'MIXED',
    description:
      'Unit Deluxe Room harian (Area Kampus ULBI Jl. Sariasih No. 54, Sarijadi, Bandung). Tarif terpisah per malam Rp 300.000/malam (bukan tarif hunian 11 bulan). Twin Bed 2 Orang, Toilet + Water Heater, Wastafel, Wifi, Keamanan 24/7.',
  });

  const dormFacilities = [
    { name: 'Kasur + Dipan 90x200', quantity: 3, notes: '3 set per kamar' },
    { name: 'Bantal + Selimut', quantity: 3, notes: '1 set per penghuni' },
    { name: 'Kamar Mandi Dalam', quantity: 1, notes: 'Di setiap kamar' },
    { name: 'Lemari Pakaian', quantity: 3, notes: '3 unit per kamar' },
    { name: 'Dapur Kering / Pantry', quantity: 1, notes: 'Tersedia di setiap lantai' },
    { name: 'Area Jemuran', quantity: 1, notes: 'Opsional / bersama' },
    { name: 'Wifi Asrama', quantity: 1, notes: 'Termasuk biaya hunian' },
    { name: 'Keamanan 24 Jam', quantity: 1, notes: 'Keamanan 24/7' },
  ];

  // 3. Anggrek: 54 rooms (201-227 Lt.2, 301-327 Lt.3)
  for (let floor = 2; floor <= 3; floor++) {
    for (let num = 1; num <= 27; num++) {
      const roomNumber = `${floor}${String(num).padStart(2, '0')}`;
      const room = await upsertRoom({
        building_id: anggrek.id,
        room_number: roomNumber,
        floor,
        room_type: 'REGULAR',
        capacity: 3,
        status: 'AVAILABLE',
        description: `Asrama Anggrek Lantai ${floor} Kamar ${roomNumber} (Isi 3 Orang)`,
      });
      await ensureRoomRate({
        room_id: room.id,
        amount: 4400000,
        billing_cycle: 'ELEVEN_MONTHS',
        occupancy_type: 'SHARED_3',
        label: 'Kamar Isi 3 Orang (11 Bulan / Semester 1 & 2)',
      });
      await linkFacilities(room.id, dormFacilities, facilityMap);
    }
  }

  // 4. Raflesia: 14 rooms (215-228 Lt.2)
  for (let num = 215; num <= 228; num++) {
    const roomNumber = String(num);
    const room = await upsertRoom({
      building_id: raflesia.id,
      room_number: roomNumber,
      floor: 2,
      room_type: 'REGULAR',
      capacity: 3,
      status: 'AVAILABLE',
      description: `Asrama Raflesia Lantai 2 Kamar ${roomNumber} (Isi 3 Orang)`,
    });
    await ensureRoomRate({
      room_id: room.id,
      amount: 4400000,
      billing_cycle: 'ELEVEN_MONTHS',
      occupancy_type: 'SHARED_3',
      label: 'Kamar Isi 3 Orang (11 Bulan / Semester 1 & 2)',
    });
    await linkFacilities(room.id, dormFacilities, facilityMap);
  }

  // 5. Gandaria: 11 active units (G-1..G-4, G-8..G-14) + 3 unshaded/inactive units (G-5..G-7)
  const gandariaFacilities = [
    { name: 'Kasur + Dipan 90x200', quantity: 4, notes: 'Dipan + Kasur di 3 kamar tidur Lt. 2' },
    { name: 'Lemari Pakaian', quantity: 4, notes: 'Lemari pakaian di kamar Lt. 2' },
    { name: 'Ruang Tamu', quantity: 1, notes: 'Lantai 1' },
    { name: 'Dapur Kering / Pantry', quantity: 1, notes: 'Pantry Lantai 1' },
    { name: 'Area Jemuran', quantity: 1, notes: 'Lantai 1 & Lantai 2' },
    { name: 'Ruang TV', quantity: 1, notes: 'Lantai 2' },
    { name: 'Wifi Asrama', quantity: 1, notes: 'Termasuk biaya hunian' },
    { name: 'Keamanan 24 Jam', quantity: 1, notes: 'Keamanan 24/7' },
  ];

  const activeGandaria = new Set(['G-1', 'G-2', 'G-3', 'G-4', 'G-8', 'G-9', 'G-10', 'G-11', 'G-12', 'G-13', 'G-14']);
  for (let i = 1; i <= 14; i++) {
    const code = `G-${i}`;
    const isActiveUnit = activeGandaria.has(code);
    const room = await upsertRoom({
      building_id: gandaria.id,
      room_number: code,
      floor: 2,
      room_type: 'GUESTHOUSE_UNIT',
      capacity: 4,
      status: isActiveUnit ? 'AVAILABLE' : 'INACTIVE',
      description: isActiveUnit
        ? `Guesthouse Gandaria Unit ${code} (Bangunan 2 Lantai, kapasitas 4 orang/unit, opsi kamar isi 2 atau isi 1)`
        : `Guesthouse Gandaria Unit ${code} (Non-aktif: tidak diarsir pada denah PDF; ringkasan resmi = 11 unit aktif / 44 orang)`,
    });

    await ensureRoomRate({
      room_id: room.id,
      amount: 6600000,
      billing_cycle: 'ELEVEN_MONTHS',
      occupancy_type: 'SHARED_2',
      label: 'Kamar Isi 2 Orang (11 Bulan / Semester 1 & 2)',
    });
    await ensureRoomRate({
      room_id: room.id,
      amount: 9900000,
      billing_cycle: 'ELEVEN_MONTHS',
      occupancy_type: 'SINGLE_1',
      label: 'Kamar Isi 1 Orang (11 Bulan / Semester 1 & 2)',
    });
    await linkFacilities(room.id, gandariaFacilities, facilityMap);
  }

  // 6. Deluxe Room (Per Night, separated from 11-month dormitory rates)
  const deluxeRoom = await upsertRoom({
    building_id: deluxe.id,
    room_number: 'DELUXE-01',
    floor: 1,
    room_type: 'DELUXE',
    capacity: 2,
    status: 'AVAILABLE',
    description: 'Deluxe Room Twin Bed (2 Orang) — Tarif Harian Rp 300.000/malam',
  });
  await ensureRoomRate({
    room_id: deluxeRoom.id,
    amount: 300000,
    billing_cycle: 'PER_NIGHT',
    occupancy_type: 'DELUXE_TWIN',
    label: 'Deluxe Room Twin Bed (Per Malam)',
  });
  await linkFacilities(
    deluxeRoom.id,
    [
      { name: 'Twin Bed', quantity: 1, notes: 'Twin Bed (2 Orang)' },
      { name: 'Toilet + Water Heater', quantity: 1, notes: 'Toilet dengan Water Heater' },
      { name: 'Wastafel', quantity: 1, notes: 'Wastafel' },
      { name: 'Wifi Asrama', quantity: 1, notes: 'Wifi' },
      { name: 'Keamanan 24 Jam', quantity: 1, notes: 'Keamanan 24/7' },
    ],
    facilityMap,
  );

  // 7. Ensure active academic period exists
  const activePeriod = await prisma.academic_periods.findFirst({ where: { is_active: true } });
  if (!activePeriod) {
    await prisma.academic_periods.upsert({
      where: { name: 'Tahun Akademik 2026/2027 (11 Bulan)' },
      create: {
        name: 'Tahun Akademik 2026/2027 (11 Bulan)',
        start_date: new Date('2026-08-01T00:00:00.000Z'),
        end_date: new Date('2027-06-30T00:00:00.000Z'),
        registration_open_at: new Date('2026-01-01T00:00:00.000Z'),
        registration_close_at: new Date('2027-05-31T23:59:59.000Z'),
        is_active: true,
      },
      update: { is_active: true },
    });
  }

  console.log('[seed:ulbi] Completed successfully!');
}

main()
  .catch((err) => {
    console.error('[seed:ulbi] Failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

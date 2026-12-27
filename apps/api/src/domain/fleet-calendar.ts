import { readOrWrite, utcNow } from './errors';

type Schedule = {
  id: string;
  vehicle_id: string;
  category: string;
  booking_status: string | null;
  public_reference: string | null;
  occupied_start: number;
  scheduled_end: number;
  actual_completion: number | null;
  occupied_end: number;
  turnaround_minutes: number;
  reposition_minutes: number;
};

type VehicleSummary = {
  id: string;
  display_name: string;
  registration_number: string | null;
  preferred_driver_name: string | null;
  status: string;
  capacity_status: string;
  passenger_capacity: number | null;
  current_id: string | null;
  current_category: string | null;
  current_booking_status: string | null;
  current_reference: string | null;
  current_service_end: number | null;
  current_scheduled_end: number | null;
  current_actual_completion: number | null;
  current_occupied_end: number | null;
  last_reference: string | null;
  last_scheduled_end: number | null;
  last_actual_completion: number | null;
  next_gap: number | null;
};

export async function getFleetCalendar(db: D1Database, now = utcNow()) {
  return readOrWrite(async () => {
    const [summary, scheduled] = await db.batch<
      VehicleSummary | (Schedule & { total: number })
    >([
      db
        .prepare(
          `
        WITH remaining AS (
          SELECT vehicle_id,occupied_end,
            LEAD(occupied_start) OVER(PARTITION BY vehicle_id ORDER BY occupied_start,id) AS next_start
          FROM vehicle_reservations WHERE status='ACTIVE' AND occupied_end>?
        ), gaps AS (
          SELECT vehicle_id,MIN(occupied_end) AS next_gap FROM remaining
          WHERE next_start IS NULL OR next_start>occupied_end GROUP BY vehicle_id
        )
        SELECT v.id,v.display_name,v.status,v.capacity_status,v.passenger_capacity,v.registration_number,
          (SELECT name FROM drivers WHERE id=v.preferred_driver_id) AS preferred_driver_name,
          c.id AS current_id,c.category AS current_category,c.booking_status AS current_booking_status,
          c.public_reference AS current_reference,c.service_end AS current_service_end,
          c.scheduled_end AS current_scheduled_end,c.actual_completion AS current_actual_completion,
          c.occupied_end AS current_occupied_end,
          p.public_reference AS last_reference,p.scheduled_end AS last_scheduled_end,p.actual_completion AS last_actual_completion,
          g.next_gap
        FROM vehicles v
        LEFT JOIN vehicle_schedule c ON c.id=(
          SELECT r.id FROM vehicle_reservations r LEFT JOIN bookings b ON b.id=r.booking_id
          WHERE r.vehicle_id=v.id AND r.status='ACTIVE'
            AND (b.status='IN_PROGRESS' OR (r.occupied_start<=? AND r.occupied_end>?))
          ORDER BY CASE WHEN b.status='IN_PROGRESS' THEN 0 ELSE 1 END,r.occupied_start,r.id LIMIT 1
        )
        LEFT JOIN vehicle_schedule p ON p.id=(
          SELECT r.id FROM vehicle_reservations r JOIN bookings b ON b.id=r.booking_id
          WHERE r.vehicle_id=v.id AND b.status='COMPLETED'
          ORDER BY b.terminal_at DESC,r.id LIMIT 1
        )
        LEFT JOIN gaps g ON g.vehicle_id=v.id
        ORDER BY v.display_name,v.id
      `,
        )
        .bind(now, now, now),
      db
        .prepare(
          `
        WITH upcoming AS (
          SELECT s.*,
            ROW_NUMBER() OVER(PARTITION BY vehicle_id ORDER BY occupied_start,id) AS position,
            COUNT(*) OVER(PARTITION BY vehicle_id) AS total
          FROM vehicle_schedule s
          WHERE reservation_status='ACTIVE' AND occupied_start>?
        )
        SELECT id,vehicle_id,category,booking_status,public_reference,occupied_start,
          scheduled_end,actual_completion,occupied_end,turnaround_minutes,reposition_minutes,total
        FROM upcoming WHERE position<=30 ORDER BY vehicle_id,occupied_start,id
      `,
        )
        .bind(now),
    ]);
    const byVehicle = new Map<string, (Schedule & { total: number })[]>();
    for (const r of (scheduled?.results as (Schedule & { total: number })[]) ??
      []) {
      const list = byVehicle.get(r.vehicle_id) ?? [];
      list.push(r);
      byVehicle.set(r.vehicle_id, list);
    }
    return {
      asOf: now,
      vehicles: ((summary?.results ?? []) as VehicleSummary[]).map((v) => {
        const overdue =
          v.current_booking_status === 'IN_PROGRESS' &&
          v.current_service_end !== null &&
          v.current_service_end <= now;
        const enabled =
          v.status === 'ACTIVE' && v.capacity_status === 'VERIFIED';
        const currentStatus = overdue
          ? 'OVERDUE'
          : v.current_booking_status === 'IN_PROGRESS'
            ? 'IN_PROGRESS'
            : v.current_id
              ? v.current_category === 'MAINTENANCE'
                ? 'MAINTENANCE'
                : v.current_category === 'OWNER_BLOCK'
                  ? 'OWNER_BLOCK'
                  : v.current_booking_status === 'CONFIRMED'
                    ? 'CONFIRMED'
                    : v.current_booking_status === 'COMPLETED' ||
                        (v.current_service_end !== null &&
                          v.current_service_end <= now)
                      ? 'TURNAROUND'
                      : 'MANUAL_TRIP'
              : !enabled
                ? v.status === 'ACTIVE'
                  ? 'CAPACITY_UNVERIFIED'
                  : v.status
                : 'AVAILABLE';
        const upcoming = byVehicle.get(v.id) ?? [];
        return {
          ...v,
          currentStatus,
          nextAvailable:
            !enabled || overdue ? null : v.current_id ? v.next_gap : now,
          upcomingCount: upcoming[0]?.total ?? 0,
          upcoming,
        };
      }),
    };
  });
}

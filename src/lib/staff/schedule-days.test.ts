import { describe, expect, it } from "vitest";
import { sofiaWallToUtc } from "@/lib/booking/time";
import { addDaysStr, buildScheduleDaysWindow } from "./schedule-days";

describe("addDaysStr", () => {
  it("преминава чисто през край на месец, година и DST смяна", () => {
    expect(addDaysStr("2026-12-30", 3)).toBe("2027-01-02");
    // Лятна смяна в България (последна неделя на март 2026: 29.03)
    expect(addDaysStr("2026-03-28", 2)).toBe("2026-03-30");
    // Зимна смяна (последна неделя на октомври 2026: 25.10)
    expect(addDaysStr("2026-10-24", 2)).toBe("2026-10-26");
  });
});

describe("buildScheduleDaysWindow", () => {
  it("строи 7 последователни дни с часове, свободни прозорци >= 20 мин и паралелен престой", () => {
    const startDateKey = "2026-12-08"; // вторник (weekday=2)
    const days = buildScheduleDaysWindow({
      startDateKey,
      daysCount: 7,
      bookings: [
        {
          id: "b1",
          serviceItemId: "s1",
          serviceName: "Боядисване",
          clientId: "c1",
          startAt: sofiaWallToUtc("2026-12-08", "10:00"),
          endAt: sofiaWallToUtc("2026-12-08", "12:00"),
          status: "completed",
          allowParallel: false,
          activeMin: 30,
          processingMin: 45,
          notes: "6.1",
          source: "phone",
          createdAt: sofiaWallToUtc("2026-12-07", "14:00"),
        },
        {
          id: "b2",
          serviceItemId: "s2",
          serviceName: "Подстригване",
          clientId: null,
          startAt: sofiaWallToUtc("2026-12-10", "11:00"),
          endAt: sofiaWallToUtc("2026-12-10", "11:45"),
          status: "confirmed",
          allowParallel: false,
          activeMin: 0,
          processingMin: 0,
          notes: null,
          source: "online",
          createdAt: sofiaWallToUtc("2026-12-08", "09:00"),
        },
      ],
      ownHours: [{ weekday: 2, openTime: "09:00", closeTime: "18:00", closed: false }],
      salonHours: [
        { weekday: 2, openTime: "10:00", closeTime: "19:00", closed: false },
        { weekday: 4, openTime: "09:00", closeTime: "18:00", closed: false },
      ],
      clientById: new Map([["c1", { id: "c1", name: "Мария", phone: "0888123456" }]]),
      bookingsWithPhoto: new Set(["b1"]),
    });

    expect(Object.keys(days)).toEqual([
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
      "2026-12-14",
    ]);

    const tue = days["2026-12-08"];
    expect(tue.bookingCount).toBe(1);
    // 09:00–10:00 свободно, 10:00–12:00 боядисване, вътре паралелен престой, 12:00–18:00 свободно
    expect(tue.items.map((x) => x.kind)).toEqual(["gap", "booking", "parallel", "gap"]);
    const bookingItem = tue.items[1];
    expect(bookingItem.kind).toBe("booking");
    if (bookingItem.kind === "booking") {
      expect(bookingItem.b.hasPhoto).toBe(true);
      expect(bookingItem.b.client?.name).toBe("Мария");
      expect(bookingItem.b.startLabel).toBe("10:00");
      expect(bookingItem.b.endLabel).toBe("12:00");
    }

    expect(days["2026-12-09"].bookingCount).toBe(0);
    expect(days["2026-12-10"].bookingCount).toBe(1);
  });
});

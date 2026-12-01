import { useState, useEffect, useMemo } from "react";
import dayjs from "dayjs";
import toast from 'react-hot-toast';
import api from "../../Router/axiosToken";
import { BOOKING_API } from "../../config/api";

// จำนวนวันสูงสุดที่จองได้ในครั้งเดียว
const MAX_DAYS = 31;

export function AddBooking({ roomData, onClose, onSave, isOverlapping, times, formatTimeInput, showStart, setShowStart, showEnd, setShowEnd, isValidTime }) {
  const [user_id, setuser_id] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState({
    roomName: roomData.room,
    room_id: roomData.room_id,
    date: roomData.date,
    endDate: roomData.date,
    capacity: roomData.capacity,
    startTime: "",
    endTime: "",
    title: roomData.existing?.title || "",
    job: roomData.existing?.job || "",
    description: roomData.existing?.description || "",
    attendee: roomData.existing?.attendee || "",
    isEditing: roomData.isEditing || false
  });

  useEffect(() => {
    api.post(import.meta.env.VITE_API_POST_Me).then((res) => {
      setuser_id(res.data.response.user_id);
    });

  }, []);

  const handleChange = (e) => {
    setForm({
      ...form,
      [e.target.name]: e.target.value
    });
  };

  // รายการวันที่จะจอง (ทุกวันตั้งแต่ date ถึง endDate)
  const bookingDays = useMemo(() => {
    const start = dayjs(form.date);
    const end = dayjs(form.endDate);
    if (!start.isValid() || !end.isValid() || end.isBefore(start, "day")) return [];

    const days = [];
    for (let d = start; !d.isAfter(end, "day"); d = d.add(1, "day")) {
      days.push(d.format("YYYY-MM-DD"));
      if (days.length > MAX_DAYS) break;
    }
    return days;
  }, [form.date, form.endDate]);

  // ดึงรายการจองล่าสุดของห้องนี้ ในทุกเดือนที่ช่วงวันครอบคลุม
  // (ข้อมูลที่หน้าแม่มีอยู่เป็นของเดือนที่เปิดดูเท่านั้น และอาจเก่าแล้ว)
  const fetchRoomBookings = async (days) => {
    const months = [...new Set(days.map(d => d.slice(0, 7)))];

    const results = await Promise.all(months.map(async (month) => {
      const res = await fetch(BOOKING_API.getRooms, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month })
      });
      if (!res.ok) throw new Error(`โหลดข้อมูลการจองไม่สำเร็จ: ${res.status}`);
      const data = await res.json();
      const room = (data.data || []).find(r => Number(r.room_id) === Number(form.room_id));
      return (room?.bookings || []).map(b => ({
        id: b.id,
        startDateTime: b.start_at,
        endDateTime: b.end_at
      }));
    }));

    return results.flat();
  };

  // HANDLE SUBMIT
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    if (form.startTime >= form.endTime) {
      toast.error("เวลาเริ่มต้องน้อยกว่าเวลาสิ้นสุด");
      return;
    }

    if (form.startTime < "08:00" || form.endTime > "17:00") {
      toast.error("ช่วงเวลาที่สามารถจองได้คือ 08:00 - 17:00");
      return;
    }

    if (dayjs(form.endDate).isBefore(dayjs(form.date), "day")) {
      toast.error("วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่ม");
      return;
    }

    if (bookingDays.length === 0) {
      toast.error("ไม่มีวันที่ต้องจองในช่วงที่เลือก");
      return;
    }

    if (bookingDays.length > MAX_DAYS) {
      toast.error(`จองได้สูงสุดครั้งละ ${MAX_DAYS} วัน`);
      return;
    }

    if (Number(form.attendee) > Number(form.capacity)) {
      toast.error(`จำนวนคนต้องไม่เกิน ${form.capacity} คน`);
      return;
    }

    setSubmitting(true);

    try {
      // เช็คชนกับการจองที่มีอยู่ ทุกวันในช่วง ก่อนบันทึกจริง
      let existing;
      try {
        existing = await fetchRoomBookings(bookingDays);
      } catch (err) {
        console.error(err);
        existing = roomData.bookings || [];
      }

      const conflictDays = bookingDays.filter(day =>
        isOverlapping(`${day}T${form.startTime}`, `${day}T${form.endTime}`, existing)
      );

      if (conflictDays.length > 0) {
        const list = conflictDays.map(d => dayjs(d).format("DD/MM/YYYY")).join(", ");
        toast.error(`ช่วงเวลานี้ถูกจองแล้วในวันที่: ${list}`, { duration: 6000 });
        return;
      }

      // บันทึกทีละวัน
      const saved = [];
      const failed = [];

      for (const day of bookingDays) {
        const payload = {
          room_id: Number(form.room_id),
          start_at: `${day} ${form.startTime}`,
          end_at: `${day} ${form.endTime}`,
          meeting_title: form.title,
          meeting_description: form.description,
          job: form.job,
          attendee_count: Number(form.attendee) || 0,
          created_by: user_id
        };

        try {
          const res = await fetch(BOOKING_API.create, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });

          if (!res.ok) {
            console.error("Server response error:", day, await res.text());
            failed.push(day);
            continue;
          }

          const result = await res.json().catch(() => null);

          saved.push({
            room: form.roomName,
            room_id: Number(form.room_id),
            startDateTime: `${day}T${form.startTime}`,
            endDateTime: `${day}T${form.endTime}`,
            meeting_title: form.title,
            meeting_description: form.description,
            job: form.job,
            attendee_count: Number(form.attendee) || 0,
            create_by: user_id,
            id: result?.id
          });
        } catch (err) {
          console.error("fetch error:", day, err);
          failed.push(day);
        }
      }

      if (saved.length > 0) {
        onSave(saved);
      }

      if (failed.length === 0) {
        toast.success(
          saved.length > 1
            ? `บันทึกรายการจองสำเร็จ ${saved.length} วัน`
            : "บันทึกรายการจองสำเร็จ"
        );
        onClose();
      } else {
        const list = failed.map(d => dayjs(d).format("DD/MM/YYYY")).join(", ");
        toast.error(
          `บันทึกสำเร็จ ${saved.length} วัน, ไม่สำเร็จ ${failed.length} วัน: ${list}`,
          { duration: 8000 }
        );
        if (saved.length > 0) onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const [totalHours, setTotalHours] = useState(0);

  const calculateTotalHours = (start, end) => {
    if (!start || !end) return 0;
    const [sH, sM] = start.split(":").map(Number);
    const [eH, eM] = end.split(":").map(Number);
    const startDate = new Date(0, 0, 0, sH, sM);
    const endDate = new Date(0, 0, 0, eH, eM);
    let diff = (endDate - startDate) / (1000 * 60 * 60);
    return diff > 0 ? diff : 0;
  };

  useEffect(() => {
    setTotalHours(calculateTotalHours(form.startTime, form.endTime));
  }, [form.startTime, form.endTime]);

  return (
    <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50">
      <div className="bg-white w-[480px] h-[800px] p-6 rounded-2xl shadow-md border border-gray-100 overflow-auto relative">

        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-md 
  text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="w-5 h-5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>

        <h2 className="text-xl font-semibold mb-6 text-gray-800">
          {form.isEditing ? "แก้ไขการจอง" : "จองห้องประชุม"}
        </h2>

        <form onSubmit={handleSubmit} className="space-y-5">

          {/* ห้องประชุม */}
          <div>
            <label className="block text-sm text-gray-600 mb-1">ชื่อห้องประชุม</label>
            <input
              value={form.roomName}
              readOnly
              className="w-full bg-gray-50 border border-gray-200 p-2.5 rounded-lg text-gray-500"
            />
          </div>

          {/* Capacity */}
          <div>
            <label className="block text-sm text-gray-600 mb-1">จำนวนที่รองรับ</label>
            <input
              value={form.capacity}
              readOnly
              className="w-full bg-gray-50 border border-gray-200 p-2.5 rounded-lg text-gray-500"
            />
          </div>

          {/* วันที่ (เริ่ม - สิ้นสุด) */}
          <div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm text-gray-600 mb-1">วันที่เริ่ม</label>
                <input
                  value={dayjs(form.date).format("DD/MM/YYYY")}
                  readOnly
                  className="w-full bg-gray-50 border border-gray-200 p-2.5 rounded-lg text-gray-500"
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">ถึงวันที่</label>
                {/* แสดงวันที่เป็น DD/MM/YYYY เสมอ (ช่อง date ของเบราว์เซอร์แสดงตาม locale เครื่อง
                    เช่น MM/DD/YYYY จึงซ่อนไว้ด้านบนแบบโปร่งใส ใช้แค่เปิดปฏิทิน) */}
                <div className="relative">
                  <div className="w-full border border-gray-200 p-2.5 rounded-lg flex items-center justify-between">
                    <span>{dayjs(form.endDate).format("DD/MM/YYYY")}</span>
                    <span className="text-gray-400">📅</span>
                  </div>
                  <input
                    type="date"
                    value={form.endDate}
                    min={form.date}
                    max={dayjs(form.date).add(2, "month").format("YYYY-MM-DD")}
                    onChange={(e) => setForm(prev => ({ ...prev, endDate: e.target.value || prev.date }))}
                    onClick={(e) => e.currentTarget.showPicker?.()}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  />
                </div>
              </div>
            </div>

            {bookingDays.length > MAX_DAYS && (
              <div className="mt-2 text-right text-sm text-red-500">
                จองได้สูงสุดครั้งละ {MAX_DAYS} วัน
              </div>
            )}
          </div>

          {/* TIME SHORTCUT BUTTONS */}
          <div className="flex flex-col items-center gap-2 mb-3 text-center">
            {/* ปุ่ม shortcut */}
            <div className="flex gap-2 justify-center w-full">
              <button
                type="button"
                onClick={() => {
                  setForm(prev => ({ ...prev, startTime: "08:00", endTime: "12:00" }));
                  setTotalHours(4);
                }}
                className="px-4 py-2 rounded-lg bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
              >
                ครึ่งเช้า
              </button>

              <button
                type="button"
                onClick={() => {
                  setForm(prev => ({ ...prev, startTime: "13:00", endTime: "17:00" }));
                  setTotalHours(4);
                }}
                className="px-4 py-2 rounded-lg bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
              >
                ครึ่งบ่าย
              </button>

              <button
                type="button"
                onClick={() => {
                  setForm(prev => ({ ...prev, startTime: "08:00", endTime: "17:00" }));
                  setTotalHours(9);
                }}
                className="px-4 py-2 rounded-lg bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
              >
                ทั้งวัน
              </button>
            </div>

            {/* เวลารวม */}
            <div className="text-sm text-gray-500 mt-1">
              เวลารวม: <span className="font-medium">
                {totalHours} ชั่วโมง{bookingDays.length > 1 ? " / วัน" : ""}
              </span>
            </div>

            {/* สรุปการจองหลายวัน ให้เห็นชัดว่าใช้เวลาเดียวกันทุกวัน */}
            {bookingDays.length > 1 && bookingDays.length <= MAX_DAYS && (
              <div className="w-full text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                จองทุกวัน {dayjs(form.date).format("DD/MM/YYYY")} – {dayjs(form.endDate).format("DD/MM/YYYY")}
                {form.startTime && form.endTime && (
                  <> เวลา <span className="font-medium">{form.startTime} – {form.endTime}</span></>
                )}
                {" "}({bookingDays.length} วัน)
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">

            {/* START */}
            <div className="relative">
              <label className="block text-sm text-gray-600 mb-1">
                เวลาเริ่ม <span className="text-emerald-600 text-xs">(กรุณากรอกเวลา)</span>
              </label>

              <input
                value={form.startTime}
                onChange={(e) => {
                  const formatted = formatTimeInput(e.target.value);
                  setForm(prev => ({ ...prev, startTime: formatted }));
                }}
                onFocus={() => setShowStart(true)}
                onBlur={() => {
                  setTimeout(() => setShowStart(false), 150);

                  if (!isValidTime(form.startTime)) {
                    setForm(prev => ({ ...prev, startTime: "" }));
                  }
                }}
                placeholder="ชั่วโมง:นาที"
                className="w-full border border-gray-200 rounded-xl px-3 py-2 
      focus:ring-2 focus:ring-emerald-400 outline-none text-center"
                required
              />

              {showStart && (
                <div className="absolute z-10 mt-1 w-full max-h-40 overflow-y-auto bg-white border rounded-xl shadow">
                  {times
                    .filter(t => t.includes(form.startTime))
                    .map(t => (
                      <div
                        key={t}
                        onClick={() => {
                          setForm(prev => ({ ...prev, startTime: t }));
                          setShowStart(false);
                        }}
                        className="px-3 py-2 hover:bg-emerald-500 hover:text-white cursor-pointer"
                      >
                        {t}
                      </div>
                    ))}
                </div>
              )}
            </div>

            {/* END */}
            <div className="relative">
              <label className="block text-sm text-gray-600 mb-1">
                เวลาสิ้นสุด <span className="text-emerald-600 text-xs">(กรุณากรอกเวลา)</span>
              </label>

              <input
                value={form.endTime}
                onChange={(e) => {
                  const formatted = formatTimeInput(e.target.value);
                  setForm(prev => ({ ...prev, endTime: formatted }));
                }}
                onFocus={() => setShowEnd(true)}
                onBlur={() => {
                  setTimeout(() => setShowEnd(false), 150);

                  if (!isValidTime(form.endTime)) {
                    setForm(prev => ({ ...prev, endTime: "" }));
                  }
                }}
                placeholder="ชั่วโมง:นาที"
                className="w-full border border-gray-200 rounded-xl px-3 py-2 
      focus:ring-2 focus:ring-emerald-400 outline-none text-center"
                required
              />

              {showEnd && (
                <div className="absolute z-10 mt-1 w-full max-h-40 overflow-y-auto bg-white border rounded-xl shadow">
                  {times
                    .filter(t => t.includes(form.endTime))
                    .map(t => (
                      <div
                        key={t}
                        onClick={() => {
                          setForm(prev => ({ ...prev, endTime: t }));
                          setShowEnd(false);
                        }}
                        className="px-3 py-2 hover:bg-emerald-500 hover:text-white cursor-pointer"
                      >
                        {t}
                      </div>
                    ))}
                </div>
              )}
            </div>

          </div>

          {/* ชื่อการอบรม */}
          <div>
            <label className="block text-sm text-gray-600 mb-1">ชื่อการอบรม</label>
            <input
              name="title"
              value={form.title}
              onChange={handleChange}
              className="w-full border border-gray-200 p-2.5 rounded-lg 
          focus:outline-none focus:ring-2 focus:ring-emerald-500"
              required
            />
          </div>

          {/* แผนก */}
          <div>
            <label className="block text-sm text-gray-600 mb-1">แผนก</label>
            <input
              name="job"
              value={form.job}
              onChange={handleChange}
              className="w-full border border-gray-200 p-2.5 rounded-lg 
          focus:outline-none focus:ring-2 focus:ring-emerald-500"
              required
            />
          </div>

          {/* description */}
          <div>
            <label className="block text-sm text-gray-600 mb-1">ข้อมูลเพิ่มเติม</label>
            <textarea
              name="description"
              value={form.description}
              onChange={handleChange}
              rows={3}
              className="w-full border border-gray-200 p-2.5 rounded-lg resize-none 
              focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          {/* attendee */}
          <div>
            <label className="block text-sm text-gray-600 mb-1">จำนวนคน</label>
            <input
              type="number"
              name="attendee"
              value={form.attendee}
              onChange={handleChange}
              max={form.capacity}
              onInvalid={(e) => {
                e.target.setCustomValidity(`จำนวนคนต้องไม่เกิน ${form.capacity}`);
              }}
              onInput={(e) => e.target.setCustomValidity("")}
              className="w-full border border-gray-200 p-2.5 rounded-lg 
              focus:outline-none focus:ring-2 focus:ring-emerald-500"
              required
            />
          </div>

          {/* Buttons */}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-gray-100 text-gray-600 
          hover:bg-gray-200 transition"
            >
              ยกเลิก
            </button>

            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-emerald-600 text-white
             hover:bg-emerald-700 transition shadow-sm disabled:opacity-60 disabled:cursor-wait"
            >
              {submitting
                ? "กำลังบันทึก..."
                : form.isEditing
                  ? "บันทึกการแก้ไข"
                  : bookingDays.length > 1
                    ? `บันทึก (${bookingDays.length} วัน)`
                    : "บันทึก"}
            </button>
          </div>

        </form>
      </div>
    </div>

  );
}

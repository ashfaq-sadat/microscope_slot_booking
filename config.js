// ============================================================
//  BX53 Microscope Booking — configuration
//  Edit this file, then push to GitHub.
// ============================================================

export const CONFIG = {
  // Paste the config object from Firebase console:
  // Project settings → General → Your apps → Web app → "SDK setup and configuration"
  // While apiKey starts with "YOUR", the app runs in DEMO mode (bookings saved only in this browser).
  firebase: {
    apiKey: "AIzaSyA1bNdTFw5oBu4xqZ1lK3rexRZchulvf34",
    authDomain: "microscope-booking.firebaseapp.com",
    projectId: "microscope-booking",
    storageBucket: "microscope-booking.firebasestorage.app",
    messagingSenderId: "1000748421043",
    appId: "1:1000748421043:web:d2cb4af3973d5c7a11c5c6",
  },

  // Hidden email domain used behind usernames (members never see or type it)
  userDomain: "bx53.lab",

  // Admin email(s) — must ALSO be listed in firestore.rules (isAdmin function)
  adminEmails: ["sadat43747@bau.edu.bd", "rashid@bau.edu.bd"],

  labName: "Department of Fisheries Management, BAU",
  instrument: "Olympus BX53 + EP50 camera",
  location: "Room 201, Department Building",
  accessContact: "Dr. Harunur Rashid",               // shown to new users who need an account
  accessEmail: "rashid@bau.edu.bd",
  developer: "Md Ashfaq Sadat",                       // developed and supported by
  developerPhone: "+8801727663491",
  provider: "Nexalyze Lab",
  providerUrl: "https://www.nexalyzelab.com",

  // Times are minutes after midnight (480 = 8:00 AM, 1020 = 5:00 PM, 1200 = 8:00 PM)
  dayStart: 480,
  dayEnd: 1200,
  groups: {
    female: { label: "Female members" },
    male:   { label: "Male members" },
  },

  // Weekday numbers: 0 = Sunday … 5 = Friday, 6 = Saturday
  offDays: [5, 6],          // Friday & Saturday: male members only, full day

  // Who may book which hours.  [start, end] in minutes.
  workdayAccess: {
    female: [480, 1020],    // female priority time (8 AM–5 PM)
    male:   [480, 1200],    // whole day — first half only if the slot is still free
  },
  offDayAccess: {
    female: null,           // no access on off days
    male:   [480, 1200],
  },
  firstHalfEnd: 1020,       // where the female-priority time ends (5 PM; for shading)

  // Purpose options shown as tick boxes when booking ("Other" is added automatically)
  purposes: [
    "Histology / tissue sections",
    "Blood smear / haematology",
    "Microplastic identification",
    "Plankton / algae identification",
    "Parasite / disease diagnosis",
    "Gut content analysis",
    "Egg / larvae / embryo imaging",
    "Cell counting",
    "Photomicrography only",
  ],

  // QR check-in / check-out (times in minutes)
  checkIn: {
    startDate: "2026-12-01",   // bookings before this date don't need check-in
    earlyMinutes: 10,          // check-in opens this long before the start
    graceMinutes: 15,          // no check-in by start + this = no-show (slot is freed)
    lateAfterMinutes: 5,       // checked in after start + this = "late"
    checkOutAfterEndMinutes: 60, // check-out still accepted this long after the end
    codeSeconds: 60,           // the lab PC QR changes this often
  },
  noShowPolicy: { limit: 3, windowDays: 30, banDays: 7 }, // 3 no-shows in 30 days = 7-day booking ban
  tzOffsetMinutes: 360,        // Bangladesh time (UTC+6), used by the security rules

  stepMinutes: 15,          // start/end times snap to this
  maxBookingMinutes: 240,   // longest single booking (admin exempt)
  bookingWindowDays: 7,     // today + next 6 days are open for booking
  maxDaysPerPerson: 3,      // one person can hold bookings on at most 3 different days
  closedWeekdays: [],       // fully closed days, e.g. [0] for Sunday
};

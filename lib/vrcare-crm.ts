// Pushes a new lead into the hospital's VR Care GrowthOS CRM
// (crm.vrcare.in) whenever someone books an appointment or submits the
// contact form — in addition to the DB record, emails, and Google Sheets
// row those already produce. There's no official API docs for this CRM;
// the endpoints and lead schema below were read directly out of its own
// (unminified) frontend JS (js/app.js, js/lead-form.js, js/utils.js).
//
// Same graceful "not configured yet" / "never block the real submission"
// pattern as lib/google-sheets.ts and lib/email.ts — a CRM outage or a
// bad credential never breaks a visitor's actual booking or enquiry.

const CRM_BASE_URL = "https://crm.vrcare.in/api";
const CRM_EMAIL = process.env.VRCARE_CRM_EMAIL;
const CRM_PASSWORD = process.env.VRCARE_CRM_PASSWORD;
const HOSPITAL_NAME = "Hopewell Hospital"; // Not in the CRM's preset hospital dropdown, but HospitalName is a free-text field.

const crmEnabled = !!(CRM_EMAIL && CRM_PASSWORD && !CRM_PASSWORD.startsWith("your-"));

// The CRM's mobile field requires exactly 10 digits (no country code) —
// strip everything else and take the last 10 digits, so "+91 91996 66246"
// or "091996-66246" both become a plain 10-digit number.
function toTenDigitMobile(raw: string): string {
  return raw.replace(/\D/g, "").slice(-10);
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

// Logs in fresh for every lead rather than caching the token — the CRM's
// JWT lasts 7 days, but a login is cheap and this avoids any token-expiry
// bookkeeping for what's already a low-frequency, best-effort side effect.
async function loginToCrm(): Promise<string> {
  const res = await fetch(`${CRM_BASE_URL}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ Email: CRM_EMAIL, Password: CRM_PASSWORD }),
  });
  const data = await res.json();
  if (!data.success || !data.token) throw new Error(data.error ?? "CRM login failed");
  return data.token as string;
}

async function createCrmLead(data: Record<string, unknown>, label: string) {
  if (!crmEnabled) {
    console.log(`[vrcare-crm] Not configured — skipping ${label} lead.`);
    return;
  }
  try {
    const token = await loginToCrm();
    const res = await fetch(`${CRM_BASE_URL}/leads`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(data),
    });
    const body = await res.json();
    if (!body.success) throw new Error(body.error ?? `CRM responded with ${res.status}`);
  } catch (err) {
    // Never let a CRM outage or bad credential break the actual
    // submission — it's already saved to the database and emailed/
    // sheeted by this point.
    console.error(`[vrcare-crm] Failed to create ${label} lead:`, err);
  }
}

export async function pushAppointmentLead(data: {
  patientName: string;
  patientPhone: string;
  patientEmail: string;
  doctorName: string;
  appointmentDateISO: string; // yyyy-MM-dd
  timeSlot: string;
  reason: string;
}) {
  await createCrmLead(
    {
      PatientName: data.patientName,
      Mobile: toTenDigitMobile(data.patientPhone),
      Email: data.patientEmail,
      Status: "New Lead",
      LeadSourceType: "Website",
      ReferredBy: HOSPITAL_NAME,
      ReferralType: "Website",
      HospitalName: HOSPITAL_NAME,
      Consultant: data.doctorName,
      OpdDate: data.appointmentDateISO,
      LeadDate: todayISO(),
      Notes: `Website appointment booking — ${data.appointmentDateISO} (${data.timeSlot}). Reason: ${data.reason}`,
    },
    "appointment"
  );
}

export async function pushChatbotLead(data: {
  name: string;
  phone: string;
  transcript: string;
}) {
  await createCrmLead(
    {
      PatientName: data.name,
      Mobile: toTenDigitMobile(data.phone),
      Status: "New Lead",
      LeadSourceType: "Website",
      ReferredBy: HOSPITAL_NAME,
      ReferralType: "Website",
      HospitalName: HOSPITAL_NAME,
      LeadDate: todayISO(),
      Notes: `Website chatbot conversation:\n${data.transcript}`,
    },
    "chatbot"
  );
}

export async function pushEnquiryLead(data: {
  name: string;
  phone: string;
  email?: string;
  enquiryType: string;
  department?: string;
  message: string;
}) {
  await createCrmLead(
    {
      PatientName: data.name,
      Mobile: toTenDigitMobile(data.phone),
      Email: data.email ?? "",
      Status: "New Lead",
      LeadSourceType: "Website",
      ReferredBy: HOSPITAL_NAME,
      ReferralType: "Website",
      HospitalName: HOSPITAL_NAME,
      Speciality: data.department ?? "",
      LeadDate: todayISO(),
      Notes: `Website contact enquiry (${data.enquiryType}): ${data.message}`,
    },
    "enquiry"
  );
}

// Form definitions for LBTrack (LBCO field tracking).
// Field types: text, textarea, date, time, select, yesno, checklist, number, signature
const base = [
  { id: "date", label: "Date", type: "date", auto: "today" },
  { id: "site", label: "Work site", type: "text" },
  { id: "name", label: "Completed by", type: "text" },
];
const sign = { id: "signature", label: "Signature (type full name)", type: "signature" };

window.FORMS = {
  forceaccount: {
    title: "Force Account Ticket",
    fields: [...base,
      { id: "job", label: "Job number", type: "text" },
      { id: "work", label: "Description of work", type: "textarea" }, sign],
  },
  fieldlog: {
    title: "Field Log",
    fields: [...base,
      { id: "job", label: "Job number", type: "text" },
      { id: "notes", label: "Field log notes", type: "textarea" }, sign],
  },
};

// Home page layout
window.MENU = {
  top: [],
  columns: [
    { title: "Field Logs", items: [
      { label: "Force Account Ticket", form: "forceaccount", icon: "file-invoice-dollar" },
      { label: "Field Log", form: "fieldlog", icon: "book" }] },
  ],
};

// Forms that exist in the LBCO Jotform account open the Jotform form (embedded).
// Remove an entry to fall back to the built-in form (saved in this browser).
window.JOTFORM = {
  forceaccount: "263286045900052", // Force Account Ticket
  fieldlog: "263304618912052",     // Field Log
};

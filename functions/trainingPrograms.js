// Training programs (28 Dec 2026). Manager Training is Cameron's
// "CIG Concepts · Manager Training Daily Log" (Google Form, read 26 Dec),
// question for question. Kept the same in src/data/trainingPrograms.js and
// functions/trainingPrograms.js: the screens show it, the server checks and
// files it. New positions (Executive Chef, Catering & Events Manager...) are
// added here as Cameron writes them.
const DAILY = ['Opening', 'Lunch Floor', 'Afternoon & Cuts', 'Dinner Floor', 'Closing'];

const PROGRAMS = {
  manager: {
    id: 'manager',
    title: 'Manager Training',
    weeks: 6,
    targetDays: 30,
    weeksList: [
      { title: 'Foundations', focus: [...DAILY, 'Reservation Management', 'Table Touch/Guest Recovery', 'Quality Control', 'Bar Management'],
        skills: ['Tech Stack', 'Nightly Report & Safe', 'OpenTable & Reservations', 'Host Stand', 'Gift Cards & To-Go', 'Private Dining'] },
      { title: 'Solo Opens & First Closes', focus: DAILY,
        skills: ['Inventory', 'Bank Run & Change Orders', 'Table Setting & Marking', '5+ Bookings & Liquor Order', 'Hosting with Trainer', 'Checkouts & Tip-Outs'] },
      { title: 'Expo & Independent Shifts', focus: DAILY, skills: ['Receiving Liquor Orders', 'Expo with Chef', 'To-Go Packing'] },
      { title: 'Bar & Back Office', focus: DAILY, skills: ['Shift Hand-Off', 'Comps & Voids', 'Catering Orders', 'Bar with Bar Manager'] },
      { title: 'Numbers & Host Stand', focus: DAILY, skills: ['P&L Entry', 'Intro to Sling Scheduling', 'Solo Host Stand Setup'] },
      { title: 'Running the Building', focus: DAILY, skills: ['Front of House Ready', 'Private Dining Prep', 'FOH Schedule Build', 'Tip-Out Tracking'] },
    ],
  },
};
const allSkills = (p) => p.weeksList.flatMap((w, i) => w.skills.map((s) => 'W' + (i + 1) + ': ' + s));

module.exports = { PROGRAMS, allSkills };

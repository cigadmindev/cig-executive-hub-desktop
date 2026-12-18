// Taste back-of-house training (Dec 2026). The course itself (day titles and
// video slots) lives in hubConfig/training and is edited in the Hub Editor;
// these are the days it starts with. Quiz questions are in trainingQuiz/day-N
// (admins only) and are dealt and marked by the server (functions/training.js).
export const TRAINING_DAYS = 6;
export const PASS_MARK = 80;
export const QUIZ_SIZE = 20;
// Six days from 18 Dec 2026 (Brenner), set out from the 14-16 Dec shoots.
export const DEFAULT_DAYS = [
  { title: 'Kitchen standards, setups & prep', videos: [] },
  { title: 'Pizza station', videos: [] },
  { title: 'Garmo & fry', videos: [] },
  { title: 'Flat top & sandwiches', videos: [] },
  { title: 'Sauté', videos: [] },
  { title: 'Closing breakdowns', videos: [] },
];
// Spelled out for the screens and the certificate.
export const DAYS_WORD = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'][TRAINING_DAYS] ?? String(TRAINING_DAYS);
export const courseDays = (cfg) => DEFAULT_DAYS.map((d, i) => ({ ...d, ...(cfg?.days?.[i] ?? {}), videos: cfg?.days?.[i]?.videos ?? [] }));
// Who looks after trainees (with admins), once training is open.
export const TRAINING_MANAGER_JOBS = ['General Manager', 'Assistant Manager', 'Executive Chef', 'Kitchen Manager', 'COO', 'Culinary Director', 'Culinary Manager'];

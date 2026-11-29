// Results visit: the patient comes back for test results and the student explains them.
// Reactions are authored, so the lesson is the same every time; they follow the main steps of SPIKES
// (set up with a warning shot, ask what the patient knows, give the news in plain words, respond to emotion,
// give the plan, check understanding). Every result restates the case's own diagnosis: nothing new is invented.

const any = (...patterns) => new RegExp(patterns.join("|"), "i");

const WARNING = any("\\bi'?m (?:afraid|sorry to)\\b", "\\bunfortunately\\b", "\\b(?:some|difficult|bad|not (?:the )?(?:best|great)) news\\b",
  "\\bi have (?:some|your) results?\\b.*\\b(?:afraid|sorry|unfortunately)\\b", "\\bprepare yourself\\b", "\\bnot what we hoped\\b");
const INVITE = any("\\bwhat do you (?:know|understand|think)\\b", "\\bwhat (?:have you|has anyone) (?:been )?told\\b",
  "\\bhow much (?:detail )?would you like\\b", "\\bwould you like me to (?:explain|go through)\\b", "\\bwhat are you (?:expecting|worried)\\b");
const EMPATHY = any("\\bi (?:can )?(?:see|understand|imagine)\\b", "\\bthat'?s (?:a lot|hard|difficult|tough)\\b",
  "\\bthis (?:must|is) (?:be )?(?:hard|difficult|a lot|upsetting|worrying)\\b", "\\bit'?s (?:ok|okay|normal|understandable) to (?:feel|be)\\b",
  "\\bi'?m (?:so |really )?sorry\\b", "\\bhow are you feeling\\b", "\\btake (?:your|a) (?:time|moment)\\b");
const CHECK = any("\\bdoes (?:that|this|it) make sense\\b", "\\bany questions\\b", "\\bwhat questions\\b", "\\bis (?:that|this) clear\\b",
  "\\bcan you tell me (?:what|how) you understood\\b", "\\bin your own words\\b", "\\bwhat (?:did you|have you) (?:take|taken|understood)\\b");

const wristVisit = {
  test: "wrist X-ray", badNews: true,
  summary: "The X-ray shows a fracture of the scaphoid, a small bone at the base of the thumb. It needs a splint for about six weeks.",
  opening: "Hi again. So... did the X-ray show anything?",
  deniedFinding: /\b(?:no(?: (?:sign|evidence) of)?|without(?: (?:sign|evidence) of)?|not|isn['’]t|nothing(?: is)?|(?:doesn['’]t|does not|didn['’]t|did not) (?:show|see|have))\s+(?:(?:a|any|scaphoid|wrist)\s+)*(?:broken|break|fracture[ds]?|crack(?:ed)?)\b/gi,
  news: any("\\bbroken\\b", "\\bbreak\\b", "\\bfractur", "\\bcrack"),
  plain: any("\\bbroken\\b", "\\bbreak\\b", "\\bcrack", "\\bsmall bone\\b", "\\bbone (?:at|near|by) (?:the base of )?(?:your|the) thumb\\b"),
  jargon: any("\\bscaphoid\\b", "\\bcarpal\\b", "\\bdistal radius\\b", "\\bimmobili[sz]", "\\bthumb spica\\b", "\\bundisplaced\\b"),
  nextSteps: any("\\bsplint\\b", "\\bcast\\b", "\\bweeks?\\b", "\\bfracture clinic\\b", "\\bpain ?killers?\\b", "\\brest\\b", "\\bfollow[- ]up\\b"),
  reactions: {
    waiting: { line: "So... what did it show?", affect: "guarded" },
    warned: { line: "Okay... you're making me nervous. Just tell me.", affect: "guarded" },
    knows: { line: "Only that it really hurts. I was hoping it's just a sprain.", affect: "guarded" },
    blunt: { line: "Wait. It's broken? I... I've got a shift tomorrow. I can't be off work.", affect: "distressed" },
    jargon: { line: "The what? Sorry, I don't know what that means. Is it bad?", affect: "guarded" },
    news: { line: "Oh no. I was hoping it was just a sprain. How long will it take to heal?", affect: "distressed" },
    empathy: { line: "Thanks. It's just a lot to take in, with work and everything.", affect: "open" },
    nextSteps: { line: "A splint for six weeks... Okay. I'll have to talk to my manager about the trays.", affect: "open" },
    check: { line: "I think so. It's a small bone by my thumb, and it needs time in a splint to heal properly.", affect: "open" },
    followUp: { line: "Will I still be able to work at the bakery?", affect: "guarded" },
  },
};

/** Per patient: the test, what it shows, and the patient's authored reactions. */
export const RESULTS_VISITS = {
  "wrist-fall": wristVisit,
  "wrist-fall-maya": {
    ...wristVisit,
    opening: "Hi, you're back! Can you tell me what the X-ray showed?",
    reactions: {
      waiting: { line: "I've been wondering about that X-ray. What did you see?", affect: "guarded" },
      warned: { line: "Oh, that makes me nervous. I'm ready. Please tell me.", affect: "guarded" },
      knows: { line: "I know you wanted to see if there's a break. I'm really hoping it's only a sprain.", affect: "guarded" },
      blunt: { line: "Oh, wait. It's actually broken? I wasn't expecting that.", affect: "distressed" },
      jargon: { line: "Could you explain what that means? I'm a bit lost.", affect: "guarded" },
      news: { line: "Oh no. I was really hoping to hear something different.", affect: "distressed" },
      empathy: { line: "Thank you. I'm worried I won't be able to afford the time off.", affect: "open" },
      nextSteps: { line: "Okay, that helps. Could you tell me how long you think it'll take?", affect: "open" },
      check: { line: "I think so. The small bone by my thumb needs time to heal in a splint.", affect: "open" },
      followUp: { line: "I still need to figure out what to tell work about tomorrow. Can we talk about that?", affect: "guarded" },
    },
  },
  "ankle-twist": {
    test: "ankle X-ray", badNews: false,
    summary: "The X-ray shows no broken bone. It is a sprain of the ligaments on the outside of the ankle.",
    opening: "Hey. Did the X-ray come back okay?",
    news: any("\\bnot? (?:broken|fractur)", "\\bno (?:break|fracture|broken bone)\\b", "\\bsprain", "\\bnothing (?:is )?broken\\b"),
    plain: any("\\bnot? broken\\b", "\\bno (?:break|broken bone)\\b", "\\bsprain", "\\bnothing (?:is )?broken\\b", "\\bligament"),
    jargon: any("\\bATFL\\b", "\\banterior talofibular\\b", "\\blateral malleolus\\b", "\\binversion injury\\b", "\\bOttawa\\b"),
    nextSteps: any("\\brest\\b", "\\bice\\b", "\\belevat", "\\bphysio", "\\bweeks?\\b", "\\bwalk", "\\bexercises?\\b", "\\bfollow[- ]up\\b"),
    reactions: {
      waiting: { line: "So? Is it broken?", affect: "guarded" },
      warned: { line: "Oh no. Is it bad?", affect: "distressed" },
      knows: { line: "I figured I'd just rolled it badly. But I need it working for Saturday.", affect: "guarded" },
      blunt: { line: "Oh, thank goodness. So I didn't break anything?", affect: "open" },
      jargon: { line: "Sorry, the what ligament? Is that bad?", affect: "guarded" },
      news: { line: "Oh, thank goodness. So I'll make the show on Saturday?", affect: "open" },
      empathy: { line: "Yeah, I was really worried about the gig. Thanks.", affect: "open" },
      nextSteps: { line: "Rest and ice, and keep it moving. I can do that.", affect: "open" },
      check: { line: "So it's a sprain, nothing broken, and it needs rest and a bit of care. Got it.", affect: "open" },
      followUp: { line: "Will I be able to work the pedals by Saturday?", affect: "guarded" },
    },
  },
  "shoulder-overhead": {
    test: "shoulder ultrasound", badNews: false,
    summary: "The ultrasound shows irritation of the tendons at the top of the shoulder (rotator cuff tendinopathy), with no tear.",
    opening: "Hello. Did the scan show what's going on with my shoulder?",
    news: any("\\btendon", "\\bno tear\\b", "\\bnot torn\\b", "\\birritat", "\\binflam", "\\btendinopathy\\b"),
    plain: any("\\btendons?\\b.*\\b(?:irritat|inflam|sore|worn)", "\\bno tear\\b", "\\bnot torn\\b", "\\boveruse\\b"),
    jargon: any("\\btendinopathy\\b", "\\brotator cuff\\b", "\\bsupraspinatus\\b", "\\bsubacromial\\b", "\\bimpingement\\b", "\\bbursitis\\b"),
    nextSteps: any("\\bphysio", "\\bexercises?\\b", "\\brest\\b", "\\bweeks?\\b", "\\bavoid\\b", "\\bpain ?killers?\\b", "\\bfollow[- ]up\\b"),
    reactions: {
      waiting: { line: "So, what did it show?", affect: "guarded" },
      warned: { line: "That doesn't sound good. Is it torn?", affect: "guarded" },
      knows: { line: "Not much. Just that it hurts when I reach up for the top shelves.", affect: "guarded" },
      blunt: { line: "Okay. So it's not torn, then?", affect: "neutral" },
      jargon: { line: "Sorry, I didn't follow that. Is it serious?", affect: "guarded" },
      news: { line: "So it's not torn? That's a relief. Will I be able to do the top shelves again?", affect: "open" },
      empathy: { line: "Thanks. It's been frustrating not being able to do my job properly.", affect: "open" },
      nextSteps: { line: "Physio and some exercises. Okay, I can do that.", affect: "open" },
      check: { line: "It's irritated tendons from overuse, no tear, and physio should help. Right?", affect: "open" },
      followUp: { line: "How long until I can do full shelving shifts again?", affect: "guarded" },
    },
  },
};

/** What one student message does, by SPIKES step. */
export function classify(visit, text) {
  const finding = visit.deniedFinding ? text.replace(visit.deniedFinding, "") : text;
  const plain = visit.plain.test(finding);
  const jargon = visit.jargon.test(finding) && !plain;
  return {
    warning: WARNING.test(text), invite: INVITE.test(text), news: visit.news.test(finding), plain, jargon,
    empathy: EMPATHY.test(text), nextSteps: visit.nextSteps.test(text), check: CHECK.test(text),
  };
}

/** The patient's reaction to the latest message, given the messages before it. */
export function react(visit, messages) {
  const earlier = messages.slice(0, -1).map(text => classify(visit, text));
  const now = classify(visit, messages.at(-1) ?? "");
  const delivered = earlier.some(step => step.news);
  const warned = earlier.some(step => step.warning) || now.warning;
  const pick = key => ({ key, ...visit.reactions[key] });
  if (now.jargon) return pick("jargon");
  if (earlier.at(-1)?.jargon && earlier.at(-1)?.news && now.plain) return pick("news");
  if (now.news && !delivered) return visit.badNews && !warned ? pick("blunt") : pick("news");
  if (!delivered && !now.news) return now.invite ? pick("knows") : now.warning ? pick("warned") : pick("waiting");
  if (now.check) return pick("check");
  if (now.nextSteps) return pick("nextSteps");
  if (now.empathy) return pick("empathy");
  return pick("followUp");
}

/** The SPIKES checklist for the whole conversation. */
export function checklist(visit, messages) {
  const steps = messages.map(text => classify(visit, text));
  const newsAt = steps.findIndex(step => step.news);
  const items = [
    { id: "warning", label: "Gave a warning shot before the news", done: !visit.badNews || (newsAt >= 0 && steps.slice(0, newsAt + 1).some(step => step.warning)) },
    { id: "invite", label: "Asked what the patient knows or wants to know", done: steps.slice(0, newsAt < 0 ? undefined : newsAt + 1).some(step => step.invite) },
    { id: "news", label: `Explained the ${visit.test} result`, done: newsAt >= 0 },
    { id: "plain", label: "Used plain words, or explained medical terms", done: newsAt >= 0 && steps.some(step => step.plain)
      && steps.every((step, i) => !step.jargon || (step.news && steps[i + 1]?.plain)) },
    { id: "empathy", label: "Acknowledged how the patient feels", done: steps.some(step => step.empathy) },
    { id: "nextSteps", label: "Explained what happens next", done: steps.some(step => step.nextSteps) },
    { id: "check", label: "Checked the patient understood", done: steps.some(step => step.check) },
  ];
  return { items, score: items.filter(item => item.done).length, total: items.length };
}

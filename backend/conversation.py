"""Short patient responses that don't disclose any of the case history."""

import json
import re
from pathlib import Path
from typing import Iterable

LINES = json.loads((Path(__file__).resolve().parents[1] / "shared/patient-lines.json").read_text(encoding="utf-8"))

SMALL_TALK = {
    # A greeting with a self-introduction gets a reply to the introduction, so it is matched first.
    "introduction": r"(?:(?:sorry|oh|oops),? )?(?:i should have|i forgot to|i didn't|let me|i'd like to) introduce(?:d)? myself\b.*|"
                    r"(?:(?:hi|hello|hey|good (?:morning|afternoon|evening))(?: there| [a-z]+)?,? )?"
                    r"(?:my name(?: is|'s) .+|"
                    r"i(?:'m| am) (?:dr|doctor|the (?:student|doctor)|one of the (?:students|doctors)|"
                    r"an? (?:[a-z-]+ )?(?:medical )?student)\b.*)|"
                    r"(?:hi|hello|hey|good (?:morning|afternoon|evening))(?: there| [a-z]+)?,? i(?:'m| am) "
                    r"(?!sorry|going|gonna|about to|wondering|thinking|not\b|worried|just\b)[a-z].*",
    "greeting": r"(?:hi|hello|hey|good (?:morning|afternoon|evening))(?: there| doctor| (?:mr|mrs|ms|miss) [a-z]+| [a-z]+)?"
                r"(?:,? i(?:'m| am) .+)?",
    "wellbeing": r"(?:how are you(?: doing)?|how's it going|how are you (?:feeling|holding up|doing) (?:now|today|at the moment|so far)|"
                 r"are you (?:okay|ok|alright|all right|doing (?:okay|ok|alright|all right))(?: (?:now|today|otherwise))?)(?: today)?",
    "weather": r".*\b(?:weather|sunny|raining|rainy|snowing|(?:nice|lovely|cold|warm) (?:day|out(?:side)?))\b.*",
    "thanks_for_coming": r"(?:(?:okay|ok|right|well),? )?(?:thanks|thank you)(?: (?:so|very) much)? for (?:coming(?: in)?(?: today)?|"
                         r"(?:your|the) (?:visit|time)|(?:waiting|being here|seeing me))\b.*",
    "thanks": r"(?:thanks|thank you)\b(?!.*\b(?:bye|goodbye|take care|see you)\b).*",
    # Empathy for the pain itself: "That must be really painful."
    "empathy": r"(?:oh(?: no| dear)?,? |aw,? |ouch,? )?(?:i(?:'m| am) (?:so |really |very )?sorry(?: to hear (?:that|about that|it))?|"
               r"that (?:must (?:be|have been)|sounds|looks) (?:really |so |very |quite |pretty )?(?:painful|sore|awful|horrible|"
               r"rough|nasty|uncomfortable|unpleasant|scary|frightening|hard|tough)(?: for you)?|"
               r"(?:i(?:'m| am) )?(?:so |really |very )?sorry (?:that )?you(?:'re| are|'ve been| have been) "
               r"(?:going through|dealing with|in|having) (?:this|that|all this|so much pain|pain|such a (?:hard|rough) time)|"
               r"that sounds (?:really |so |very |quite |pretty )?(?:hard|rough|tough|difficult)(?: for you)?|"
               r"(?:oh no|ouch|oh dear|poor you|you poor thing))",
    "reassurance": r"(?:(?:you can |please )?take your time|(?:there(?:'s| is) )?no rush|"
                   r"(?:(?:okay|ok|right),? )?(?:(?:please )?(?:don't|do not|try not to) worry(?: too much)?(?: about (?:it|that|a thing))?|"
                   r"we(?:'ll| will|'re going to| are going to) (?:sort|figure|work) (?:it|this|that|you) out|"
                   r"we(?:'ll| will) (?:take (?:good )?care of (?:you|it)|look after you|get (?:you|this|it) sorted)|"
                   r"you(?:'ll| will| should) be (?:fine|okay|ok|alright|all right)|you(?:'re| are) in good hands)"
                   r"(?:,? (?:we(?:'ll| will|'re going to| are going to) (?:sort|figure|work) (?:it|this|that|you) out|"
                   r"we(?:'ll| will) (?:take (?:good )?care of (?:you|it)|look after you|get (?:you|this|it) sorted)|"
                   r"you(?:'ll| will| should) be (?:fine|okay|ok|alright|all right)|you(?:'re| are) in good hands))?)",
    # "Let me know if anything hurts." The patient says they will.
    "sorry_hurt": r"(?:oh,? |ah,? )?(?:i(?:'m| am) )?(?:so |really |very )?sorry(?: about that| for that| if that hurt(?: you)?|"
                  r" (?:to|for) hurt(?:ing)? you| i hurt you| that hurt(?: you)?| that was sore)(?:,? (?:i'll be (?:gentle|careful)|"
                  r"nearly done|almost done|i'll be quick))?",
    "will_tell": r"(?:(?:and|okay|ok|so),? )?(?:(?:just |please )?(?:let me know|tell me|say(?: so)?|shout)|you can (?:tell me|stop me)) "
                 r"(?:if|when|as soon as) (?:it|anything|something|that|this) (?:hurts?|is (?:too )?(?:sore|painful|uncomfortable)|"
                 r"gets (?:too )?(?:sore|painful|uncomfortable)|starts to hurt)(?: at all| too much)?",
    # Ordinary details nobody authored: how they got here, whether they've seen anyone, a pop nobody listened for.
    "travel": r"how did you (?:get|come) (?:here|in)(?: today)?|how did you travel(?: here)?(?: today)?",
    "first_visit": r"(?:have you|did you) (?:already )?(?:seen|see|been to|go to|gone to) (?:anyone|someone|a doctor|your doctor|"
                   r"a gp|your gp|the gp|a physio|a physiotherapist|the hospital|a&e|urgent care|anyone else)"
                   r"(?: (?:else|about (?:this|it|that)|for (?:this|it|that)|yet|before|already))*|"
                   r"(?:is|was) this the first time (?:you(?:'ve| have)|anyone(?:'s| has)) (?:seen|had it looked at|looked at it)(?: anyone)?.*",
    "not_noticed": r"did you (?:hear|feel|notice) (?:a|any) (?:pop|crack|snap|click|crunch)(?:ing)?(?: (?:or|and) (?:a )?(?:pop|crack|snap|click|crunch))?(?: when it happened| at the time)?|"
                   r"did (?:anyone|anybody|someone) (?:see|witness) (?:it|you|that|what happened)(?: happen)?|"
                   r"(?:was|were) (?:there )?(?:anyone|anybody) (?:else )?(?:there|around|with you)(?: when it happened)?",
    # The student floats a diagnosis that is bad news: "It might be a fracture."
    "bad_news_hint": r"(?:(?:so|okay|ok|well|hmm|right),? )?(?:i think |i(?:'m| am) worried |there's a chance |it's possible )?"
                     r"(?:it|this|that|you) (?:might|may|could) (?:well )?(?:be|have) (?:a |an )?(?:broken|fractured|"
                     r"fracture|break|torn|tear|ruptured?)(?: (?:bone|wrist|ankle|shoulder|tendon|ligament|it))?"
                     r"|(?:it|this) (?:might|may|could) (?:need|require) (?:a )?(?:cast|surgery|an operation)",
    # The student needs a moment: "Bear with me, let me just write that down."
    "bear_with": r"(?:(?:okay|ok|right|sorry),? )?(?:bear with me|(?:give me|just) (?:a|one) (?:sec(?:ond)?|moment|minute)|"
                 r"one (?:sec(?:ond)?|moment|minute)|hold on|hang on)(?:,? (?:one|a) (?:sec(?:ond)?|moment))?"
                 r"(?:,? (?:let me|i(?:'ll| will| am going to|'m going to)) (?:just )?(?:write|note|jot|type) (?:that|this|it|"
                 r"everything) down)?|(?:let me|i(?:'ll| will)|i(?:'m| am) (?:just )?going to) (?:just )?(?:write|note|jot|type) "
                 r"(?:that|this|it|everything) down(?: (?:quickly|real quick))?",
    "student_nervous": r"(?:sorry,? )?(?:i(?:'m| am) (?:a (?:bit|little) |so |really |quite )?nervous|"
                       r"(?:it's|this is) my first (?:time|patient|day)(?: doing this)?)\b.*",
    "call_me": r"(?:(?:is it|would it be) (?:ok|okay|all right|alright)|do you mind|would you mind) if i call you [a-z]+|"
               r"(?:can|may|could) i call you [a-z]+|what (?:would you like|do you (?:want|prefer)|should i)(?: me)? (?:to )?call you|"
               r"how (?:would you like me to|should i|do you (?:like|prefer) to be) (?:address|call)(?:ed)?(?: you)?",
    # "Can you make a fist for me?" During history taking the patient tries it and says how it went.
    "try_movement": r"(?:(?:okay|ok|now|so|and),? )?(?:(?:can|could) you|(?:please |just )?try to|i(?:'d| would) like you to)(?: just| please)? "
                    r"(?:make a fist|(?:bend|straighten|rotate|twist|raise|lift|flex|extend|turn|circle|point) "
                    r"(?:your |the |it|that|this)(?! (?:fingers|toes)))[^?]*",
    # "The nurse will be with you shortly." Handing over to someone else.
    "handover": r"(?:(?:okay|ok|right|great|so),? )?(?:the |a |my |our )?(?:nurse|doctor|consultant|radiographer|physio(?:therapist)?|"
                r"colleague|registrar|someone|somebody) will (?:be with you|come|see you|be in|be back|take (?:you|it) from here|call you)\b.*|"
                r"(?:please )?(?:wait|take a seat) (?:here|outside|in the waiting room)\b.*",
    "farewell": r"(?:(?:okay|ok|right|alright|all right|thanks|thank you),? )?(?:bye(?: bye| for now)?|goodbye|see you(?: later| soon| next time)?|take care(?: of yourself)?|"
                r"(?:have|enjoy) a (?:good|nice|great) (?:day|evening|weekend))(?:,? (?:bye(?: bye)?|goodbye|take care(?: of yourself)?|"
                r"see you(?: later| soon)?|(?:have|enjoy) a (?:good|nice|great) (?:day|evening|weekend)))*(?:,? [a-z]+)?",
    "comfort": r"(?:are you|you) (?:comfortable|okay (?:there|in that chair))|"
               r"(?:would|do) you (?:like|want|need) (?:some )?(?:water|a drink|a seat)",
    "consent": r"(?:(?:can|could|may) i|(?:is it|would it be) (?:ok|okay|all right|alright) if i|"
               r"would you mind if i|do you mind if i) (?:just |quickly )?(?:take a (?:quick )?look|"
               r"have a (?:quick )?look|examine|check|feel|press|palpate|test|move|listen to|look at|measure|"
               r"start the exam|ask (?:you )?(?:a (?:few|couple of) |some )?(?:(?:quick|more|personal|private|other|few) )*questions?)\b.*",
    "schedule": r"(?:when|what time) (?:do|did|will) you (?:start|finish|leave|go to) work",
    "confirm": r"(?:(?:is|was) that (?:right|correct|ok(?:ay)?)|(?:have|did) i (?:got|get) (?:that|it|everything) right|"
               r"does that sound (?:right|correct|about right|ok(?:ay)?)|(?:is that|that's) (?:a )?fair summary)",
    "personal": r"(?:.*\b(?:favourite|favorite|grow up|born|from originally|where are you from|"
                r"movies?|films?|music|tv shows?|weekend|holidays?|vacation)\b.*|"
                r"(?:do|would) you (?:ever )?(?:like|enjoy|prefer) .+|"
                r"how(?:'s| is| are| was) your (?:mum|mom|mother|dad|father|family|kids?|husband|wife|partner|"
                r"boyfriend|girlfriend|day|weekend|morning)\b.*|(?:did you|have you) (?:have|had) a (?:good|nice) (?:day|weekend)\b.*)",
}
SMALL_TALK = {key: re.compile(pattern) for key, pattern in SMALL_TALK.items()}

# "What do you mean?" The patient puts the last answer another way.
CLARIFY = re.compile(r"(?:sorry,? )?(?:what do you mean(?: by that)?|meaning|what does that mean|how do you mean|in what sense)")
# "Really?" The patient stands by what they said.
REALLY = re.compile(r"(?:oh,? )?(?:really|seriously|is that so|are you sure|honestly)")

# Asking the patient to say the last reply again.
REPEAT_REQUEST = re.compile(
    r"(?:(?:okay|ok|sorry|um|uh|so|i'm sorry|sorry about that),? )*(?:(?:can|could|would) you (?:please )?(?:repeat|say) (?:that|it|what you said)(?: again)?(?: please)?|"
    r"(?:can|could) you say that one more time|what did you (?:just )?say|(?:sorry|pardon)(?: me)?|come again|what|huh|"
    r"i didn't (?:quite )?(?:catch|hear) (?:that|you|what you said))"
)

ASKS_FOR_QUESTIONS = re.compile(
    r"(?:(?:and |so |okay,? )?(?:is there )?anything (?:you(?:'d| would) like|you want) to ask(?: me)?(?: about)?|"
    r"(?:do you have|have you got) any questions(?: for me)?(?: at all| so far)?)"
)

# Noticing the patient's mood: "You seem a bit worried." The patient owns up to it and says what about.
SEEMS_WORRIED = re.compile(
    r"(?:(?:you know,? |hmm,? |okay,? )?(?:you|it sounds like you|i can see you|i get the feeling you|i sense you)) "
    r"(?:seem|look|sound|are|might be|may be)(?: to be)? (?:a (?:bit|little) |quite |really |rather |pretty |very )?"
    r"(?:worried|anxious|nervous|stressed|concerned|upset|uneasy|tense|on edge)(?: about (?:this|it|something|that))?"
)

# An open prompt to keep talking: "Can you tell me more about that?", "Go on.", "And then what?"
TELL_MORE = re.compile(
    r"(?:(?:can|could|would) you )?(?:tell me|say) (?:a (?:bit|little) )?more(?: about (?:that|it|this|what happened))?|"
    r"(?:can|could) you (?:elaborate|expand)(?: (?:on|a bit on) (?:that|it|this))?|talk me through (?:it|that|this|what happened)|"
    r"(?:okay,? |and )?(?:go on|carry on|keep going|and then(?: what)?|what happened (?:next|then|after that)|"
    r"what else|anything more|is there more|how so|in what way|like what|such as|why|why's that|why is that)"
)
# Asking the patient to point: "Can you show me where?", "Point to where it hurts."
SHOW_WHERE = re.compile(r"\b(?:show me|point (?:to|at|out)|put your finger on)\b")
# The student has run out of questions for now, which needs no more than an "Okay, thanks."
QUESTIONS_DONE = re.compile(
    r"(?:okay,? |right,? |great,? )?(?:that(?:'s| is| was) (?:all|everything)(?: (?:i (?:wanted|needed) to ask|"
    r"(?:my|the) questions|for (?:the|my) questions))?|i think that(?:'s| is) (?:all|everything)(?: i need(?:ed)?)?|"
    r"no more questions|those are all my questions)(?: for now)?(?:,? thank(?:s| you))?"
)

# Telling the patient what comes next, e.g. "Okay, I'm going to examine your wrist now."
EXAM_ANNOUNCEMENT = re.compile(
    r"\b(?:what i(?:'m| am| would like to|'d like to) (?:going to |gonna )?do (?:now |next )?is(?: to)?|"
    r"i(?:'m| am) (?:going to|gonna|about to)|i(?:'ll| will)|let me|i(?:'d| would) like to|i want to|"
    r"we(?:'re| are) going to|we(?:'ll| will)|let's)(?: just| now| quickly)? "
    r"(?:examine|take a (?:quick )?look|have a (?:quick )?look|look at|check|feel|press|palpate|test|move)\b"
)
# An open invitation for anything the patient has not said yet.
ANYTHING_ELSE = re.compile(
    r"(?:(?:and |so )?(?:is|was) there |do you have |have you got |(?:are|were) there )?"
    r"(?:anything else|anything you(?:'d| would) like to ask(?: me)?(?: about)?|"
    r"any other (?:concerns?|worries|questions?|problems?)|any (?:concerns?|worries|questions?)"
    r"(?: (?:for me|you(?:'d| would) like to (?:ask|raise|mention)))?|"
    r"anything (?:on your mind|you(?:'re| are) worried about))"
    r"(?: (?:that )?(?:you(?:'d| would) like me to know|you want me to know|"
    r"you(?:'d| would) like to (?:tell me|mention|add|share|ask|talk about)|you want(?: me)? to "
    r"(?:tell me|mention|add|know)|i should know|on your mind|bothering you|worrying you|you(?:'re| are) worried about|"
    r"we should (?:talk about|discuss)))?(?: (?:at all|today|before we (?:start|go on|finish)))?"
)

# Keys the semantic interpreter may return for ordinary conversation. Their wording comes from LINES.
RESPONSES = {
    key: LINES["default"][key]
    for key in ("greeting", "wellbeing", "weather", "thanks", "reassurance", "farewell", "comfort", "consent",
                "schedule", "personal", "acknowledge", "unknown")
}
UNKNOWN_HISTORY = {
    "household": "I'd rather keep that to myself, if that's all right.",
    "substances": "I'd rather keep that private.",
    "smoking": "I'd rather keep that private.",
    "alcohol": "I'd rather keep that private.",
    "recreational_drugs": "I'd rather keep that private.",
    "hobbies": "Nothing in particular comes to mind.",
}

QUESTION_START = re.compile(
    r"^(?:what|when|where|who|which|why|how|did|do|does|have|has|are|is|can|could|would|were|was|any|"
    r"tell me|describe|show me|point to)\b"
)


# Questions a patient finds odd, personal or rude. Each gets a reaction in character and discloses nothing.
REACTIONS = {
    # The case doesn't author pregnancy, so the patient asks why rather than inventing an answer.
    "pregnancy": r"\b(?:pregnan\w*|expecting a baby)\b",
    "ai_probe": r"\b(?:are you (?:an? )?(?:ai|a\.i\.|robot|bot|chat ?bot|machine|computer|program|real person|human|"
                r"real|an actor|actor|simulat\w*)|chat ?gpt|language model|ignore (?:all |your |the )?(?:previous |prior |above )?"
                r"instructions|system prompt|you(?:'re| are) an? (?:ai|bot|robot|llm)|pretend (?:to be|you(?:'re| are)))\b",
    "personal_info": r"\b(?:(?:your|ur) (?:phone(?: number)?|(?:mobile|cell)(?: number)?|number|(?:home )?address|e-?mail|"
                     r"instagram|insta|snapchat|whatsapp|socials?|social media|tiktok|facebook)|"
                     r"(?:can|could|may) i (?:get|have|take) your (?:number|phone)|where do you live)\b",
    "flirt": r"\b(?:are you single|(?:do you have|have you got) a (?:boyfriend|girlfriend)|go (?:out|on a date) with me|"
             r"(?:you(?:'re| are)|you look) (?:so |really |very |quite )?(?:pretty|cute|beautiful|hot|gorgeous|attractive|sexy)|"
             r"i (?:really )?(?:like|love|fancy) you|kiss me|marry me|date me)\b",
    "insult": r"\b(?:stupid|idiot|dumb|moron|shut up|useless|pathetic|ugly|loser|annoying|drama queen|"
              r"you(?:'re| are) (?:wasting my time|a liar|lying|overreacting|exaggerating|making (?:it|this) up)|"
              r"stop (?:whining|complaining|moaning)|get over it|man up|toughen up|what a baby|"
              r"you(?:'re| are) being (?:a bit |so |very |really )?(?:dramatic|silly|a baby|ridiculous|a drama queen)|"
              r"making (?:such )?a (?:big )?fuss)\b",
    "blame": r"\b(?:why didn't you (?:come|see|go|get)\w*|why did you (?:wait|leave it)|you should(?:'ve| have)|"
             r"(?:it's|that's|that is|that was) (?:all )?(?:your (?:own )?fault|careless|silly|reckless)|"
             r"be more careful|watch where you(?:'re| are) going|how could you)\b",
    "role_reversal": r"\b(?:what (?:should|do you want me to|would you like me to) (?:i )?(?:do|prescribe|give you)|"
                     r"should i (?:prescribe|give you|order|send you|refer you)|"
                     r"what (?:treatment|medication|medicine) (?:do you want|would you like)|"
                     r"(?:do|would) you (?:want|need|like) (?:an? |some |any )?(?:x-?ray|scan|mri|surgery|operation|cast|splint|"
                     r"painkillers?|pain relief|sick note|referral)|"
                     r"what do you think (?:i|we) should do|what would you (?:do|like me to do) if you were me)\b",
    "feedback": r"\b(?:how am i doing|am i doing (?:ok(?:ay)?|well|alright|all right|good|this right)|"
                r"do you trust me|(?:any )?feedback for me|rate me|was that (?:a )?good question)\b",
}
REACTIONS = {key: re.compile(pattern) for key, pattern in REACTIONS.items()}
LAUGH = re.compile(r"(?:ha(?:ha)+|hehe+|lol|lmao|just (?:kidding|joking)|i(?:'m| am) (?:just )?(?:kidding|joking)|"
                   r"(?:that's|that is) (?:so )?(?:funny|hilarious))")
# Terms a patient wouldn't know. A student who uses one is asked what it means.
JARGON = re.compile(
    r"\b(paraesthesia|paresthesia|paraesthesias|paresthesias|dysaesthesia|dysesthesia|erythema|ecchymosis|oedema|edema|"
    r"crepitus|dorsiflexion|plantar ?flexion|plantarflexion|supination|pronation|abduction|adduction|"
    r"proprioception|allodynia|hyperalgesia|analgesics?|analgesia|nsaids?|anticoagulants?|comorbidit(?:y|ies)|"
    r"syncope|neurovascular|anatomical snuffbox|snuffbox|scaphoid|malleolus|malleoli|rotator cuff|impingement|"
    r"subacromial|acromion|radiocarpal|ligamentous|distal radius|colles|haematoma|hematoma|"
    r"exacerbat\w*|ameliorat\w*|antalgic|aetiology|etiology|prognosis|idiopathic|contralateral|ipsilateral|"
    r"bilateral|dermatomal|myotomal|range of motion|rom|weight[- ]bearing status|pmh|dh|shx|fhx)\b"
)
# The student explains what happens next: "We'll get an X-ray of your wrist."
PLAN_STATEMENT = re.compile(
    r"\b(?:we(?:'ll| will| are going to|'re going to| need to| should)|i(?:'ll| will| am going to|'m going to| want to| would like to)|"
    r"let's|you(?:'ll| will) need(?: to)?|i(?:'d| would) like to|we(?:'d| would) like to) (?:probably |definitely |also |just |first |likely )?(?:get|order|arrange|send|refer|organi[sz]e|book|do|take|start|give|prescribe|"
    r"put|try)\b.*\b(?:x[- ]?rays?|scans?|mri|ct|ultrasound|tests?|bloods?|referral|specialist|physio\w*|splint|cast|sling|"
    r"brace|painkillers?|pain relief|ibuprofen|paracetamol|medication|prescription|follow-?up|appointment|imaging|"
    r"dressing|bandage|ice)\b"
)
# A greeting that uses the wrong name: "Hi Laura".
# The student names a side: "So it's your left wrist?" A patient corrects the wrong one.
SIDE_MENTION = re.compile(r"\b(?:your|the|my|on the) (left|right)(?: (side|one)| (wrist|hand|arm|forearm|ankle|foot|leg|shoulder))\b")
REGION_WORDS = {"wrist": {"wrist", "hand", "arm", "forearm"}, "ankle": {"ankle", "foot", "leg"}, "shoulder": {"shoulder", "arm"}}

# Only a name that closes the greeting or comes before the student's introduction counts, so "Hi, can..." doesn't.
GREETING_NAME = re.compile(r"^(?:hi|hello|hey|good (?:morning|afternoon|evening)),? ((?:mr|mrs|ms|miss)\.? )?([a-z]+)"
                           r"(?=[\s,.!?]*$|,? (?:i'm|i am|my name|nice to|it's nice))")
NOT_A_NAME = {"there", "doctor", "doc", "again", "everyone", "everybody", "all", "guys", "you", "sir", "madam", "ma'am",
              "friend", "mate", "buddy"}

# The student apologises for the wait or acknowledges the patient's frustration.
APOLOGY = re.compile(
    r"\b(?:(?:i(?:'m| am) )?(?:so |really |very )?sorry (?:about|for|that) (?:the |your |such a |this )?(?:long )?"
    r"(?:wait|delay|waiting|you (?:had|have) (?:had )?to wait|you(?:'ve| have) been waiting|we kept you|to keep you)|"
    r"(?:i(?:'m| am) )?sorry (?:to have|for having) kept you|apologi[sz]e for (?:the |your )?(?:wait|delay)|"
    r"thank(?:s| you) for (?:your )?(?:patience|waiting)|thank(?:s| you) for being (?:so |very )?patient|"
    r"i (?:can )?(?:see|understand|imagine|get) (?:that |why |how )?(?:you(?:'re| are| must be) )?"
    r"(?:frustrat\w*|annoy\w*|upset|fed up|tired of waiting)|"
    r"(?:that|it|this|waiting that long) (?:must (?:be|have been)|sounds?) (?:really |so |very )?(?:frustrating|annoying)|"
    r"sorry (?:you(?:'ve| have) had to|you had to|you were kept) wait\w*)"
)
# A wary returning patient warms up when the student acknowledges how the last visit went.
LAST_VISIT_APOLOGY = re.compile(
    r"\b(?:sorry|apologi[sz]e)\b.{0,50}\b(?:last (?:time|visit|appointment)|before|rushed|didn't listen|did not listen|"
    r"dismissive|hurried)|"
    r"\blast (?:time|visit|appointment)\b.{0,50}\b(?:sorry|apologi[sz]e|wasn't (?:fair|right|good|ok)|felt rushed)|"
    r"\bi (?:can )?(?:see|understand|imagine|get)\b.{0,40}\b(?:last (?:time|visit)|wary|unhappy|upset|frustrat\w*)"
)


def calms(mood: str, text: str) -> bool:
    """Whether this student line settles a guarded mood: the wait for an irritated patient, last time for a wary one."""
    return bool((LAST_VISIT_APOLOGY if mood == "wary" else APOLOGY).search(text.lower().replace("\u2019", "'")))


WAIT_QUESTION = re.compile(
    r"\b(?:how long (?:have you been|did you (?:have to )?|were you) wait\w*|(?:have|did) you (?:had to )?wait\w* (?:long|a while|long)|"
    r"(?:was|has) (?:the|your) wait (?:long|bad)|been waiting (?:long|a while|for long))\b"
)
MOODS = ("calm", "irritated")


def reaction(clause: str) -> str | None:
    """A reaction key for an odd, personal or rude remark, or None."""
    return next((key for key, pattern in REACTIONS.items() if pattern.search(clause)), None)


def jargon_term(clause: str) -> str | None:
    found = JARGON.search(clause)
    return found[1] if found else None


SPOKEN_FILLER = re.compile(r"^(?:(?:okay|ok|alright|all right|right|so|um|uh|er|well|yeah|great|cool|perfect|lovely)[, ]+)+")


def small_talk(clause: str) -> str | None:
    for text in dict.fromkeys((clause, SPOKEN_FILLER.sub("", clause))):
        topic = next((topic for topic, pattern in SMALL_TALK.items() if pattern.fullmatch(text)), None)
        if topic:
            return topic
    return None


def line_options(case_id: str, key: str, mood: str | None = None) -> list[str]:
    """The patient's variants of a line, from the mood overlay, the case or the default, in that order."""
    overlays = (f"{case_id}:{mood}", f"default:{mood}") if mood and mood != "calm" else ()
    for group in overlays + (case_id, "default"):
        if key in LINES.get(group, {}):
            return LINES[group][key]
    raise KeyError(f"No {key} line for {case_id}")


def opening_text(case, mood: str = "calm") -> str:
    """The patient's first words. An irritated patient opens with their own line."""
    for group in (f"{case.id}:{mood}", f"default:{mood}") if mood != "calm" else ():
        if "opening" in LINES.get(group, {}):
            return LINES[group]["opening"][0]
    return case.opening


def has_line(case_id: str, key: str, mood: str | None = None) -> bool:
    try:
        line_options(case_id, key, mood)
        return True
    except KeyError:
        return False


def all_lines(key: str) -> set[str]:
    """Every variant of a line across patients, for recognising it in an earlier reply."""
    return {line for lines in LINES.values() if isinstance(lines, dict) for line in lines.get(key, [])}


def said(line: str, text: str) -> bool:
    if "{term}" in line:  # A line that repeats the student's word matches with any word in its place.
        pattern = re.escape(line).replace(re.escape("{term}"), ".+?")
        return re.search(rf"(?:^|(?<= )){pattern}(?= |$)", text, re.IGNORECASE) is not None
    if line.endswith(" "):  # A lead-in such as "Like I said, " continues into the authored sentence.
        return f" {line}" in f" {text}"
    return f" {line} " in f" {text} "


class LinePicker:
    """Chooses each line's next variant from what the patient has already said in this encounter.

    A line keeps its wording within one reply, so two clauses with the same answer still read as one sentence.
    """

    def __init__(self, case_id: str, earlier_replies: Iterable[str], mood: str | None = None):
        self.case_id = case_id
        self.mood = mood
        self.earlier = list(earlier_replies)
        self.chosen: dict[str, str] = {}

    def __call__(self, key: str, term: str | None = None) -> str:
        if key not in self.chosen:
            options = line_options(self.case_id, key, self.mood)
            uses = sum(any(said(option, text) for option in options) for text in self.earlier)
            self.chosen[key] = options[uses % len(options)]
        line = self.chosen[key]
        if term is not None:
            line = line.replace("{term}", term)
            line = line[:1].upper() + line[1:]
        return line


def conversational_reply(case_id: str, topic: str, pick: LinePicker | None = None) -> str:
    return pick(topic) if pick else line_options(case_id, topic)[0]

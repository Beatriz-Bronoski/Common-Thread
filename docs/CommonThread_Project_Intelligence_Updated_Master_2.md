# CommonThread

> Historical design reference, retained for context. It may describe planned or superseded behavior. For implemented architecture, current UI, integration scope and verification, use [the current architecture](../ARCHITECTURE.md), [README](../README.md) and [integration status](INTEGRATION_STATUS.md).


**Different languages. Different skills. One shared conversation.**
Updated project brief — September 19, 2026
This brief supersedes the earlier online-and-in-person scope. CommonThread now focuses exclusively on in-person conversations. It describes the intended product and demo; implementation and performance still need validation.
**Report-generation update:** The earlier design with three competing report agents (template-, detail-, and action-focused) and user selection among candidates has been replaced by a sequential multi-agent pipeline: a Fact Extractor, a Template Writer, and an independent Verifier. Each user receives one verified report that they can edit.

## 1. Problem statement

Hackathons bring together students from different countries, but collaboration often happens in one shared language—usually English. For participants who are less comfortable in that language, contributing involves extra work: translating thoughts, following fast-moving discussions, and finding the right moment to speak. Under time pressure, an idea can arrive after the team has moved on, a question can go unasked, or a decision can be understood differently.
We have experienced this while working as a multilingual team at HackMIT. We can collaborate, but the experience is not equally effortless for everyone. Sitting at the same table does not automatically mean having equal access to the conversation.
The challenge continues afterward, when each teammate must turn the discussion into the documents they need. Teams need a way to help people follow the conversation as it happens, preserve contributions, and carry a consistent understanding into their work.
This statement reflects our team's experience rather than a claim that every multilingual team struggles or that organizers provide no support.
**Pitch-slide version:** Everyone is at the table. Not everyone can follow the conversation equally easily.

## 2. What CommonThread is

CommonThread is an AI assistant for in-person multilingual team conversations. A shared device listens to the discussion, and a teammate who prefers another language hears translated speech through headphones connected to their own device.
With participants' permission, CommonThread also records and transcribes the meeting, identifies speakers with corrections available, and transforms the discussion into personalized reports using templates uploaded by users.
**Personalization comes from each user's uploaded template and instructions—not from assigning them a predefined job role.**

## 3. Target users

Our initial audience is multilingual student teams collaborating face to face at hackathons, building student startups, or working on university projects.
The first use case is a team primarily speaking English and a teammate who prefers to listen in Portuguese. English–Portuguese is the proposed demo pair, not a promise of support for every language.
These teammates share a project but bring different language backgrounds, skills, and working formats. Early-stage startup teams and small businesses are potential expansion audiences.

## 4. Purpose

Help a teammate follow an in-person discussion in a language they understand comfortably, while preserving the team's shared decisions and turning the conversation into useful documents afterward.
CommonThread connects three moments:

1. **During the conversation:** Hear translated speech and follow what the group is discussing.
2. **At the end:** Review what was said, who contributed, and what was agreed.
3. **Afterward:** Receive the discussion in the format needed to continue the work.

## 5. Vision

A team where language confidence does not determine who can follow the conversation or whose ideas are carried forward.
We want teammates to stay present with one another instead of repeatedly stopping the discussion to request interpretation or reconstructing missed details afterward.
The first demo supports understanding the team's speech in one direction. Helping the listener speak back through translated audio is a separate future capability; it should not be implied by the initial listening experience.

## 6. Pitch

Hackathons bring people together from around the world, but the conversation at the table often happens in one language. Following it can take extra effort when that is not your strongest language.
**CommonThread helps multilingual student teams understand each other in person. A shared device captures the discussion, while a teammate hears translated speech through their headphones. After the meeting, CommonThread turns the same conversation into the documents each person needs, using their own uploaded templates.**
**One conversation. Every contribution carried forward.**

### Short pitch

CommonThread helps multilingual teams follow in-person conversations through live headphone translation, then turns the discussion into personalized documents using each teammate's uploaded template.

### Spoken introduction

“We're a multilingual team. We noticed that sitting at the same table doesn't mean everyone experiences the conversation the same way. When you're translating in your head, the discussion can move on before you're ready. CommonThread lets a teammate hear the conversation in their preferred language through headphones, then helps everyone turn the shared discussion into the documents they need.”

## 7. The complete in-person flow

### Step 1: Create the session

The host opens CommonThread on a laptop or supported phone and creates a meeting. The group knows recording and translation are active. One device is designated to capture the room.

### Step 2: Connect the listener

The teammate opens the same session on their own device through a session link or QR code, chooses their listening language, and connects headphones. For the demo, the group speaks English and the listener selects Portuguese.
The listener's device receives translation; it does not start a second room recording.

### Step 3: Add output templates

Participants can upload the document structure they want the meeting to produce, such as a product brief or pitch outline. This can happen before the discussion or before final report generation. Users without a template can choose a general recap.

### Step 4: Start the conversation

The shared microphone captures the teammates' speech. CommonThread transcribes short speech segments, translates them using recent conversation context, and generates speech in the listener's selected language.

```text
Teammates speaking English at the table
                   ↓
       Shared device microphone
                   ↓
        Original-language transcript
                   ↓
      Contextual Portuguese translation
                   ↓
          Generated Portuguese speech
                   ↓
       Listener's device and headphones
```

The listener also has original and translated captions available. Translation follows the speaker with a processing delay; it is not instantaneous.

### Step 5: Preserve the meeting record

While translation runs, the app retains the original recording and transcript according to the session's recording settings. Original text remains separate from translated text so later reports can be checked against what was actually said.
The app separates speakers where possible and allows participants to correct names. It must not imply reliable live identity recognition if attribution is only finalized after recording.

### Step 6: End and confirm

The host stops recording. The app finalizes the transcript and lets participants correct speaker attribution and flag unclear passages before generating final reports.

### Step 7: Generate personalized documents

A Fact Extractor agent pulls decisions, owners, deadlines, and open questions from the finalized meeting record, keeping source IDs. A Template Writer agent then fills each user's uploaded template from those shared facts, and an independent Verifier agent checks structure, source support, and consistency before the user previews and edits the result.

### Step 8: Review and use the result

A product brief and a pitch outline may emphasize different details, but both are written from the same extracted facts and must preserve the same decisions, owners, and deadlines. Important claims link to transcript evidence. Information not discussed remains explicitly missing.

## 8. What users upload

Users upload a template or configuration describing how the output should be organized. Examples:

|   |
| - |

Template
Example sections

|   |
| - |

Product brief

|   |
| - |

Problem, users, features, constraints, decisions, open questions

|   |
| - |

Campaign plan

|   |
| - |

Audience, message, channels, budget, next steps

|   |
| - |

Project update

|   |
| - |

Progress, blockers, decisions, owners

|   |
| - |

Pitch outline

|   |
| - |

Problem, solution, audience, differentiation, demo
The first prototype should support one defined format, such as JSON or Markdown. Arbitrary PDF, slide, and complex document-layout imports are outside the initial scope.

```json
{
  "template_name": "Product Brief",
  "output_language": "English",
  "sections": [
    "Problem",
    "Target users",
    "Agreed features",
    "Constraints",
    "Next steps",
    "Open questions"
  ],
  "style": "Concise and actionable",
  "missing_information": "Mark as not discussed",
  "include_source_references": true
}
```

If a user uploads a previously completed example, extract the structure for confirmation. Do not reuse its old names, dates, budgets, or project facts.

## 9. AI and multi-agent workflow

Keep the live listening experience separate from the heavier report-generation workflow.

### Live path

Audio capture → transcription → contextual translation → generated speech → listener headphones.
Prioritize usable delay and clear output. Do not run any report agents on the live path. Agents work only after the meeting ends, so they cannot add delay to translated speech. If speech generation fails, show that audio translation is unavailable and keep captions available where possible.

### Report path

Finalized speaker-attributed transcript → Fact Extractor → shared facts with source IDs → Template Writer (one per selected template) → Verifier → user review and edit.

```text
      Finalized speaker-attributed transcript
                       ↓
              1. FACT EXTRACTOR
      decisions, owners, deadlines, open questions
              (each item keeps source IDs)
                       ↓
              SHARED FACT SET
                       ↓
      ┌────────────────┴────────────────┐
      ▼                                 ▼
2. TEMPLATE WRITER               2. TEMPLATE WRITER
 (teammate A's template)         (teammate B's template)
      │                                 │
      └────────────────┬────────────────┘
                       ▼
                3. VERIFIER
   checks each claim against the original transcript
                       ↓
         flagged?  → Writer revises once → Verifier re-checks
                       ↓
       Verified report per teammate, with transcript links
```

| Agent | Responsibility |
| - | - |
| Fact Extractor | Extracts decisions, owners, deadlines, constraints, and open questions from the finalized transcript. Distinguishes proposals, decisions, suggestions, and assigned work. Every item keeps its utterance IDs. Invents nothing. |
| Template Writer | Fills one user's uploaded template from the shared facts, in that user's requested style and output language. Marks anything not discussed as "Not discussed." One instance runs per selected template, in parallel. |
| Verifier | Works independently of the writer. Checks every claim against the original transcript, confirms required sections are present, and flags anything unsupported or inconsistent with the shared facts. |

**How the pipeline behaves**

- **One fact set for every report.** All reports are written from the same extracted facts, so a product brief and a pitch outline cannot disagree on decisions, owners, or deadlines.
- **Independent checking.** The Verifier is separate from the writer. Agreement between agents is not treated as proof of correctness.
- **One repair pass.** If the Verifier flags a claim, the Template Writer revises it once and the Verifier re-checks. If a claim is still unsupported, it stays visibly flagged for the user instead of being silently kept or dropped.
- **The user stays in control.** Each user receives one report with editing controls and source references. Verification reduces errors but does not guarantee accuracy.
- **Regeneration.** When transcript content or speaker attribution changes, the affected reports are regenerated and re-verified.

**Suggested build order:** Fact Extractor with one Template Writer first, then the Verifier, then parallel writers for multiple templates.

## 10. Accuracy and interaction requirements

- Show that recording and translation are active, with stop controls.
- Use one room capture device to avoid duplicate recording.
- Keep generated audio in headphones to reduce feedback into the shared microphone.
- Preserve original-language evidence alongside translations.
- Allow speaker-name correction before attributing commitments in reports.
- Distinguish proposals, decisions, suggestions, and assigned work.
- Do not invent owners, deadlines, budgets, or facts to complete a template.
- Treat uploaded templates as formatting requirements, not permission to invent content.
- Flag ambiguity instead of guessing private jokes or unsupported meanings.
- Make material translation corrections visible; a later correction cannot undo audio already heard.
- Regenerate affected reports when transcript content or attribution changes.

Headphones will not completely remove the original voices in the room. The prototype must test whether hearing the room plus delayed translation is comfortable enough to follow. Do not promise perfect isolation or simultaneous interpretation.

## 11. Why AI is essential

The system must interpret spoken language in context and express it in another language while the conversation continues. It must then transform unstructured discussion into different user-defined formats without changing the team's agreed facts.
AI connects speech, meaning, speaker contributions, and document structure. The verification stage checks that the final outputs remain grounded in the original record rather than simply sounding polished.

## 12. Connection to the Meta track

CommonThread's connection story is a multilingual team sharing a physical space and gaining better access to the same conversation.
The headphone translation experience helps a teammate follow the discussion without repeatedly relying on another person to interpret. The meeting record helps preserve contributions, and template-based outputs carry the shared understanding into the work that follows.
The demo should show a real moment of understanding: a teammate follows an idea through translation, responds or asks a relevant question, and sees the resulting decision preserved in the documents. Productivity supports the connection story rather than replacing it.

### Proposed Meta technology use

Based on the track announcement supplied in the conversation, evaluate Muse Voice Transcribe for transcription and Muse Spark for template interpretation, translation where supported, extraction, report generation, and review.
Translated audio also requires speech generation. Do not assume that a transcription API provides speech synthesis or voice replication. Confirm API access, supported languages, endpoint capabilities, and measured latency before selecting components.
Other permitted providers can supply components as needed. Extra image, social-graph, or hardware integrations are not required for the core experience.

## 13. Initial prototype scope

|   |
| - |

Area
Proposed limit

|   |
| - |

Setting

|   |
| - |

In person only

|   |
| - |

Scenario

|   |
| - |

A small hackathon team discussing its project

|   |
| - |

Language direction

|   |
| - |

English speech to Portuguese listening

|   |
| - |

Capture

|   |
| - |

One shared device microphone

|   |
| - |

Listener

|   |
| - |

One participant device with headphones

|   |
| - |

Speech pattern

|   |
| - |

One person speaking at a time

|   |
| - |

Voice

|   |
| - |

Standard generated voice

|   |
| - |

Supporting display

|   |
| - |

Original and translated captions

|   |
| - |

Recording

|   |
| - |

Original meeting audio and finalized transcript

|   |
| - |

Speaker attribution

|   |
| - |

Separation with manual name correction

|   |
| - |

Personalization

|   |
| - |

Two uploaded templates, such as product brief and pitch outline

|   |
| - |

Outputs

|   |
| - |

One verified report per uploaded template, with transcript evidence
Online meetings, meeting bots, browser meeting plugins, voice replication, and custom hardware integrations are outside this scope. Additional language directions and listeners are later extensions.

## 14. Demo narrative

1. Introduce a multilingual hackathon team sitting together. Explain that the discussion is in English, while one teammate prefers Portuguese.
2. Start CommonThread on the shared capture device.
3. The listener joins on their device, selects Portuguese, and puts on headphones.
4. A teammate explains a project feature in English. Show the original transcript, Portuguese text, and generated audio reaching the listener.
5. The listener demonstrates understanding by asking a relevant question or confirming the idea in a way supported by the prototype. Do not imply reverse audio translation is implemented unless it is.
6. The group makes an explicit decision, assigns one task, and leaves one deadline unresolved.
7. End recording and confirm speaker names.
8. Generate a product brief and pitch outline using uploaded templates. Show that both are built from the same extracted facts, preserve the same decision, and leave the missing deadline unknown.
9. Open a transcript reference to show where a claim came from.

## 15. Validation priorities

The first milestone is the actual headphone experience, not a polished report screen.
Test whether:

1. The shared microphone clearly captures the relevant speech.
2. The listener receives translated audio without feedback or repeated segments.
3. A bilingual reviewer confirms the intended meaning of the demo translation.
4. The measured delay is usable for the listener; report observed results rather than promising instantaneous output.
5. The original transcript and speaker corrections support accurate report attribution.
6. Each report follows its uploaded template without inventing missing fields.
7. Shared decisions remain consistent across reports generated from different templates, and the Verifier catches an unsupported claim deliberately seeded during testing.
8. Capture, network, or speech-generation failures are clearly visible.

Captions are a useful fallback but do not fulfill the complete spoken-translation promise. If audio playback is not ready, describe the working prototype accurately.

## 16. Positioning and submission

Existing tools already provide translation, in-person recording, and customized summaries. CommonThread should not claim those individual capabilities are new.
Our hypothesis is that multilingual hackathon teams benefit from a focused in-person experience connecting private translated listening, a shared meeting record, and documents shaped by each teammate's own templates.
For the Meta track, prepare the working prototype, a two- to three-minute demo video, a public repository, and a short explanation of the audience, human connection, and essential AI role, as requested in the supplied announcement. Eligibility and official rules still require separate verification.
**One conversation. Every contribution carried forward.**

# COMMONTHREAD — UPDATED TEAM IMPLEMENTATION MASTER
## Core Architecture + Person 1 / Person 2 / Person 3 Contracts
### Updated: September 20, 2026

> **Important:** The complete original CommonThread brief above is preserved unchanged.
> This section is the updated implementation contract for the three-person engineering split.
> Where this implementation appendix is more specific than the original brief, it describes the intended implementation contract rather than silently rewriting the original brief.

---

# 17. Core Product Principle

CommonThread is fundamentally a **connection product**, not a meeting summarizer.

The core problem we are solving is:

> **People who are physically together should be able to participate in the same conversation even when they do not share the same comfortable language.**

The first portion of the system — the **During-Meeting Conversation Engine** — is therefore the technically dominant portion of the project.

The second portion — **CommonThread Project Intelligence** — should remain deliberately simpler:

```text
FINALIZED CONVERSATION
        ↓
PROJECT INTELLIGENCE
        ↓
USEFUL STRUCTURED OUTPUT
```

The third portion — **Experience / UI / Integration** — makes both portions understandable and demoable.

The project should not become a generic "AI meeting assistant" with a translation feature attached.

The hierarchy is:

```text
                    COMMONTHREAD
                         │
                         ▼
          ┌──────────────────────────┐
          │  CORE: HUMAN CONNECTION │
          │      DURING MEETING     │
          └────────────┬─────────────┘
                       │
             ┌─────────┴─────────┐
             ▼                   ▼
       SAME-LANGUAGE        MULTILINGUAL
       CONVERSATION          CONVERSATION
             │                   │
             └─────────┬─────────┘
                       ▼
                FINAL MEETING
                   RECORD
                       │
                       ▼
          COMMONTHREAD PROJECT
                INTELLIGENCE
                       │
                       ▼
                USEFUL OUTPUT
                       │
                       ▼
                    UI / UX
```

---

# 18. Three-Person Ownership

## PERSON 1 — DURING-MEETING CONVERSATION ENGINE

### Mission

Make the live in-person conversation work.

Person 1 owns:

- Host session creation
- One-device room capture
- Automatic language detection
- Speech-to-text
- Speaker diarization
- Speaker enrollment / name association
- Speaker correction
- Live translation
- Translation routing
- Listener device connection
- Headphone audio delivery
- Optional reverse-language input architecture
- Live captions
- Recording
- Final transcript creation
- Conversation confidence / uncertainty metadata
- Finalized JSON handoff to Person 2

### Person 1 does NOT own

- Meeting decisions
- Project-state interpretation
- Startup analysis
- Product brief generation
- Pitch generation
- Project charts
- Final post-meeting intelligence

Person 1 answers:

> **WHAT HAPPENED?**

---

# 19. PERSON 2 — COMMONTHREAD PROJECT INTELLIGENCE

### Mission

Take the finalized meeting record and extract the smallest useful set of structured project information.

Person 2 should NOT build a giant generic meeting-analysis system.

The goal is:

> **Turn a conversation into a compact representation of the project's current state.**

Person 2 owns:

1. Project state
2. Work allocation
3. Blockers / risks
4. Technical state
5. Changes
6. Knowledge gaps
7. Startup / product context when explicitly discussed
8. Pitch / demo context when explicitly discussed
9. Template-based report generation: Fact Extractor → Template Writer → Verifier (see Section 9), reusing the same evidence IDs as the project state

Person 2 does NOT own:

- Live translation
- Audio
- Microphone
- Speaker diarization
- Live UI
- Headphone routing
- Arbitrary autonomous actions

Person 2 answers:

> **WHAT DOES THE CONVERSATION MEAN FOR THE PROJECT?**

---

# 20. PERSON 3 — EXPERIENCE / UI / INTEGRATION

### Mission

Make the system understandable and useful to the user.

Person 3 owns:

- Host UI
- Listener UI
- Session join flow
- QR / session code
- Live transcript display
- Original / translated captions
- Translation status
- Speaker display
- Meeting completion screen
- Project Intelligence dashboard
- Evidence drill-down
- Timeline
- Team workload visualization
- Blocker visualization
- Technical architecture visualization
- Product brief / pitch output screens
- API integration between Person 1 and Person 2
- Demo polish

Person 3 answers:

> **HOW DOES THE USER EXPERIENCE AND USE IT?**

---

# 21. THE CORE DEVICE PRINCIPLE

We should minimize devices.

## Target demo setup

```text
             ┌────────────────────────┐
             │      HOST DEVICE       │
             │                        │
             │  Laptop / supported    │
             │  phone                 │
             │                        │
             │  Room microphone       │
             │  Speech processing     │
             │  Speaker recognition   │
             │  Translation engine    │
             └───────────┬────────────┘
                         │
                         │ Session
                         │
               ┌─────────┴─────────┐
               │                   │
               ▼                   ▼
          LISTENER DEVICE     OPTIONAL CLIENTS
          Phone + earbuds     Later extension
```

The room should have **one primary capture device**.

This reduces:

- duplicate audio
- echo
- synchronization problems
- multiple transcription streams
- multiple recordings
- hardware complexity

The listener's device primarily exists to:

- select language
- receive translated captions
- receive translated audio
- optionally provide reverse-language speech later

---

# 22. TWO MODES

## MODE 1 — SAME-LANGUAGE MEETING

Everyone is speaking the same primary language.

Example:

```text
Yash → English
Lily → English
Carlos → English
```

The system:

```text
ROOM AUDIO
   ↓
LANGUAGE DETECTION
   ↓
TRANSCRIPTION
   ↓
SPEAKER DIARIZATION
   ↓
SPEAKER NAME ASSOCIATION
   ↓
FINAL TRANSCRIPT
```

Translation can be disabled or simply not delivered.

The important output is:

```text
Who said what?
When?
In what language?
With what confidence?
```

---

# 23. MODE 2 — MULTILINGUAL MEETING

Example:

```text
Meeting language: English

Yash → English
Lily → English
Carlos → Portuguese
```

Host:

```text
ONE ROOM MICROPHONE
        ↓
ENGLISH SPEECH
        ↓
TRANSCRIPTION
        ↓
CONTEXTUAL TRANSLATION
        ↓
PORTUGUESE
        ↓
CARLOS' DEVICE
        ↓
HEADPHONES
```

The same architecture should support more language pairs later.

The demo should not require one device per speaker.

---

# 24. SPEAKER ENROLLMENT

At session start, participants can optionally identify themselves.

Example:

```text
YASH:
"Hi, my name is Yash."

LILY:
"Hi, my name is Lily."

CARLOS:
"Hi, my name is Carlos."
```

Person 1 associates:

```text
voice → participant_id → name
```

However:

> A voice identification result is never treated as perfectly reliable.

Every speaker attribution should carry:

```text
speaker_confidence
```

and the final transcript should allow correction.

---

# 25. SPEAKER ENROLLMENT JSON

```json
{
  "event_type": "participant_enrollment",
  "schema_version": "1.0",

  "session_id": "ct_session_001",

  "participant": {
    "participant_id": "speaker_001",
    "name": "Yash",
    "preferred_language": "en",

    "voice_profile": {
      "enrolled": true,
      "voice_profile_id": "vp_001"
    }
  },

  "evidence": {
    "enrollment_utterance_id": "utt_001"
  }
}
```

---

# 26. SESSION START JSON — PERSON 1

```json
{
  "event_type": "session_started",
  "schema_version": "1.0",

  "session": {
    "session_id": "ct_session_001",
    "mode": "same_language",
    "primary_language": "en",

    "supported_languages": [
      "en",
      "pt"
    ]
  },

  "capture": {
    "device_role": "host",
    "single_room_capture": true,
    "recording_enabled": true
  },

  "translation": {
    "enabled": false,
    "source_language": "en",
    "target_languages": []
  },

  "participants": []
}
```

For multilingual mode:

```json
{
  "event_type": "session_started",
  "schema_version": "1.0",

  "session": {
    "session_id": "ct_session_002",
    "mode": "multilingual",
    "primary_language": "en"
  },

  "capture": {
    "device_role": "host",
    "single_room_capture": true,
    "recording_enabled": true
  },

  "translation": {
    "enabled": true,
    "source_language": "en",
    "target_languages": [
      "pt"
    ]
  },

  "participants": []
}
```

---

# 27. PARTICIPANT JOIN JSON

```json
{
  "event_type": "participant_joined",
  "schema_version": "1.0",

  "session_id": "ct_session_002",

  "participant": {
    "participant_id": "speaker_003",
    "name": "Carlos",
    "preferred_language": "pt",

    "device": {
      "device_id": "device_003",
      "role": "listener"
    },

    "audio": {
      "headphones_connected": true,
      "microphone_enabled": false
    }
  }
}
```

The participant's device does **not** become a second room recorder.

---

# 28. CANONICAL UTTERANCE JSON — MOST IMPORTANT CONTRACT

This is the most important object Person 1 sends downstream.

```json
{
  "utterance_id": "utt_042",

  "participant": {
    "participant_id": "speaker_001",
    "name": "Yash"
  },

  "timing": {
    "start_seconds": 142.52,
    "end_seconds": 148.91
  },

  "language": {
    "detected": "en",
    "confidence": 0.98
  },

  "speech": {
    "original_text": "Let's use PostgreSQL for the backend.",
    "transcription_confidence": 0.96
  },

  "speaker": {
    "identification_confidence": 0.93,
    "attribution_status": "confirmed"
  },

  "translation": [],

  "evidence": {
    "audio_reference": "audio://ct_session_002/142.52-148.91"
  }
}
```

---

# 29. MULTILINGUAL UTTERANCE JSON

```json
{
  "utterance_id": "utt_057",

  "participant": {
    "participant_id": "speaker_003",
    "name": "Carlos"
  },

  "timing": {
    "start_seconds": 201.10,
    "end_seconds": 207.84
  },

  "language": {
    "detected": "pt",
    "confidence": 0.97
  },

  "speech": {
    "original_text": "Eu acho que devemos testar primeiro.",
    "transcription_confidence": 0.95
  },

  "speaker": {
    "identification_confidence": 0.91,
    "attribution_status": "confirmed"
  },

  "translation": [
    {
      "translation_id": "tr_057_001",

      "source_language": "pt",
      "target_language": "en",

      "translated_text": "I think we should test it first.",

      "translation_confidence": 0.94,

      "target_participants": [
        "speaker_001",
        "speaker_002"
      ],

      "delivery": {
        "captions": true,
        "audio": true,
        "status": "delivered"
      }
    }
  ],

  "evidence": {
    "audio_reference": "audio://ct_session_002/201.10-207.84"
  }
}
```

---

# 30. REVERSE TRANSLATION JSON — ARCHITECTURE READY, NOT CORE REQUIREMENT

The architecture should allow the multilingual participant to speak back.

But this should not force the first demo to implement it if the core listening experience is not stable.

```json
{
  "event_type": "reverse_translation",

  "session_id": "ct_session_002",

  "source": {
    "participant_id": "speaker_003",
    "language": "pt",
    "text": "Podemos testar isso agora?"
  },

  "target": {
    "language": "en",
    "participants": [
      "speaker_001",
      "speaker_002"
    ]
  },

  "translation": {
    "text": "Can we test this now?",
    "confidence": 0.95
  },

  "delivery": {
    "captions": true,
    "audio": false,
    "status": "delivered"
  }
}
```

This keeps reverse translation possible without making it a dependency of the core architecture.

---

# 31. FINAL TRANSCRIPT JSON — PERSON 1 → PERSON 2

At the end of the meeting, Person 1 produces ONE canonical finalized object.

```json
{
  "schema_version": "1.0",

  "session": {
    "session_id": "ct_session_002",

    "started_at": "2026-09-20T10:00:00Z",
    "ended_at": "2026-09-20T10:45:32Z",

    "mode": "multilingual",

    "primary_language": "en",

    "languages_detected": [
      "en",
      "pt"
    ]
  },

  "participants": [
    {
      "participant_id": "speaker_001",
      "name": "Yash",
      "preferred_language": "en",
      "voice_profile_id": "vp_001"
    },
    {
      "participant_id": "speaker_002",
      "name": "Lily",
      "preferred_language": "en",
      "voice_profile_id": "vp_002"
    },
    {
      "participant_id": "speaker_003",
      "name": "Carlos",
      "preferred_language": "pt",
      "voice_profile_id": "vp_003"
    }
  ],

  "transcript": [
    {
      "utterance_id": "utt_001",
      "participant_id": "speaker_001",
      "speaker_name": "Yash",

      "start_seconds": 2.41,
      "end_seconds": 7.82,

      "language": "en",

      "original_text": "I think we should use EfficientNetV2.",

      "speaker_confidence": 0.94,
      "transcription_confidence": 0.97,

      "translations": [],

      "evidence": {
        "audio_reference": "audio://ct_session_002/2.41-7.82"
      }
    },

    {
      "utterance_id": "utt_002",
      "participant_id": "speaker_003",
      "speaker_name": "Carlos",

      "start_seconds": 8.10,
      "end_seconds": 13.42,

      "language": "pt",

      "original_text": "Eu concordo. Acho que devemos testar primeiro.",

      "speaker_confidence": 0.92,
      "transcription_confidence": 0.95,

      "translations": [
        {
          "translation_id": "tr_002_001",
          "target_language": "en",
          "translated_text": "I agree. I think we should test it first.",
          "translation_confidence": 0.94
        }
      ],

      "evidence": {
        "audio_reference": "audio://ct_session_002/8.10-13.42"
      }
    }
  ],

  "meeting_metadata": {
    "recording_available": true,
    "recording_reference": "recording://ct_session_002",

    "speaker_corrections": [],

    "uncertain_segments": []
  },

  "finalization": {
    "status": "finalized",
    "finalized_at": "2026-09-20T10:45:35Z"
  }
}
```

---

# 32. CRITICAL HANDOFF RULE

Person 1 sends Person 2:

```text
SESSION
+
PARTICIPANTS
+
FINAL TRANSCRIPT
+
TIMESTAMPS
+
LANGUAGES
+
SPEAKER IDs
+
CONFIDENCE
+
TRANSLATION RECORD
+
EVIDENCE REFERENCES
```

Person 1 does NOT send:

```text
"decision": ...
"startup_score": ...
"project_quality": ...
"team_performance": ...
```

Those belong downstream.

---

# 33. COMMONTHREAD PROJECT INTELLIGENCE

## Person 2's philosophy

Keep this layer small.

The core output should be a **project state**, not a giant meeting report.

The Project Intelligence layer answers:

```text
What are we building?
Who owns what?
What's blocked?
What changed?
What do we need to figure out?
What should we carry forward?
```

---

# 34. PROJECT INTELLIGENCE — CANONICAL JSON

```json
{
  "schema_version": "1.0",

  "session_id": "ct_session_002",

  "project_state": {
    "project_name": null,

    "problem": null,

    "solution": null,

    "target_users": [],

    "current_scope": [],

    "completed": [],

    "in_progress": [],

    "planned": []
  },

  "work_allocation": {
    "tasks": []
  },

  "blockers": [],

  "technical_state": {
    "technologies": [],
    "architecture_decisions": [],
    "integrations": [],
    "technical_dependencies": []
  },

  "changes": [],

  "knowledge_gaps": [],

  "startup_context": {
    "user_problem": null,
    "target_users": [],
    "solution": null,
    "product_features": [],
    "assumptions": [],
    "validation_needed": []
  },

  "pitch_context": {
    "problem": null,
    "solution": null,
    "demo_flow": [],
    "demo_ready": [],
    "not_demo_ready": [],
    "missing": []
  },

  "evidence_index": {}
}
```

---

# 35. PROJECT STATE SKILL

### Task

Extract only explicit information about:

- What the team is building
- Why they are building it
- Who it is for
- Current scope
- Completed features
- Features currently being built
- Planned features
- Explicitly removed features

### Do not infer

Do not invent:

- target market
- product strategy
- feature priority
- project status

unless supported by the meeting or prior project context.

### Output

```json
{
  "project_state": {
    "project_name": "CommonThread",

    "problem": "Multilingual teams need to follow in-person discussions.",

    "solution": "Live translated listening plus post-meeting project intelligence.",

    "target_users": [
      "multilingual hackathon teams"
    ],

    "current_scope": [
      "in-person meetings",
      "one room capture device",
      "live translation",
      "post-meeting intelligence"
    ],

    "completed": [],

    "in_progress": [
      "live translation pipeline"
    ],

    "planned": [
      "project intelligence dashboard"
    ]
  }
}
```

---

# 36. WORK ALLOCATION SKILL

This is intentionally focused on **explicit work ownership**.

```json
{
  "tasks": [
    {
      "task_id": "task_001",

      "task": "Implement realtime transcription",

      "owner": "Yash",

      "status": "in_progress",

      "deadline": null,

      "dependencies": [],

      "evidence": [
        "utt_042"
      ]
    }
  ]
}
```

Never assign a person based on:

- who spoke most
- who usually handles frontend
- who appears technically knowledgeable
- inferred personality
- previous unrelated meetings

Only explicit evidence.

---

# 37. BLOCKERS / RISKS SKILL

Keep this concrete.

```json
{
  "blockers": [
    {
      "blocker_id": "blocker_001",

      "description": "Translation latency is too high for the demo.",

      "affected_area": "live_translation",

      "owner": "Yash",

      "status": "open",

      "evidence": [
        "utt_091"
      ]
    }
  ]
}
```

Risks can include:

- integration uncertainty
- missing API capability
- missing data
- unresolved dependency
- time constraint explicitly discussed

Do not generate a "risk" merely because something sounds difficult.

---

# 38. TECHNICAL STATE SKILL

```json
{
  "technical_state": {
    "technologies": [
      {
        "name": "OpenAI",
        "purpose": "speech / language processing",
        "evidence": [
          "utt_120"
        ]
      }
    ],

    "architecture_decisions": [
      {
        "decision": "Use one host device for room capture.",
        "reason": "Avoid duplicate audio streams.",
        "evidence": [
          "utt_121"
        ]
      }
    ],

    "integrations": [],

    "technical_dependencies": []
  }
}
```

---

# 39. CHANGE INTELLIGENCE

This is useful across multiple meetings.

```json
{
  "changes": [
    {
      "change_id": "change_001",

      "area": "capture_architecture",

      "previous_state": "Multiple participant microphones",

      "new_state": "One host room microphone",

      "reason": "Reduce duplicate audio and synchronization problems",

      "evidence": [
        "utt_150"
      ]
    }
  ]
}
```

If there is no previous project state available, do not fabricate one.

---

# 40. KNOWLEDGE GAP SKILL

```json
{
  "knowledge_gaps": [
    {
      "gap_id": "gap_001",

      "topic": "Realtime WebSocket audio streaming",

      "why_needed": "Team needs to determine how the live audio path should be implemented.",

      "priority": "high",

      "status": "open",

      "evidence": [
        "utt_166"
      ]
    }
  ]
}
```

This can later feed a research assistant or audio-learning feature.

---

# 41. STARTUP / PRODUCT CONTEXT

Only extract startup information when it is actually discussed.

```json
{
  "startup_context": {
    "user_problem": "Multilingual teams have difficulty following fast in-person discussions.",

    "target_users": [
      "multilingual hackathon teams"
    ],

    "solution": "CommonThread",

    "product_features": [
      "live translation",
      "speaker-aware transcript",
      "project intelligence"
    ],

    "assumptions": [
      {
        "statement": "Teams may want persistent project intelligence after meetings.",
        "status": "unvalidated",
        "evidence": [
          "utt_201"
        ]
      }
    ],

    "validation_needed": []
  }
}
```

Do not generate market size, revenue projections, or business conclusions unless the team actually discusses them or a separate research stage provides them.

---

# 42. PITCH CONTEXT

The Pitch Skill extracts what the team has actually established.

```json
{
  "pitch_context": {
    "problem": "Multilingual teams can struggle to follow fast discussions.",

    "solution": "CommonThread provides translated listening during in-person conversations.",

    "demo_flow": [
      "Create session",
      "Listener joins",
      "Select language",
      "Start conversation",
      "Receive translated audio",
      "Generate project intelligence"
    ],

    "demo_ready": [],

    "not_demo_ready": [],

    "missing": []
  }
}
```

It should not invent a marketing claim just because it sounds good.

---

# 43. EVIDENCE INDEX

Every important Project Intelligence object should point back to the transcript.

```json
{
  "evidence_index": {
    "task_001": [
      "utt_042"
    ],

    "blocker_001": [
      "utt_091"
    ],

    "change_001": [
      "utt_150"
    ],

    "gap_001": [
      "utt_166"
    ]
  }
}
```

This is one of the most important architectural rules in the whole project.

---

# 44. PERSON 2 — FINAL OUTPUT JSON

The final output passed to Person 3 should look like:

```json
{
  "schema_version": "1.0",

  "session_id": "ct_session_002",

  "project_intelligence": {

    "project_state": {},

    "work_allocation": {},

    "blockers": [],

    "technical_state": {},

    "changes": [],

    "knowledge_gaps": [],

    "startup_context": {},

    "pitch_context": {}
  },

  "evidence_index": {},

  "generation_metadata": {
    "source": "finalized_transcript",
    "status": "complete"
  }
}
```

---

# 45. PERSON 3 — UI DATA CONTRACT

Person 3 should not need to understand the internal AI logic.

They receive structured objects.

Example:

```json
{
  "dashboard": {

    "project": {
      "name": "CommonThread",
      "problem": "...",
      "scope": []
    },

    "team": {
      "members": [],
      "tasks": []
    },

    "status": {
      "completed": [],
      "in_progress": [],
      "blocked": []
    },

    "technical": {
      "technologies": [],
      "architecture_decisions": []
    },

    "research": {
      "knowledge_gaps": []
    },

    "pitch": {
      "demo_flow": [],
      "missing": []
    },

    "evidence": {}
  }
}
```

---

# 46. UI VISUALIZATION CONTRACT

The UI can map:

```text
project_state
      ↓
PROJECT CARD

work_allocation
      ↓
TEAM GRAPH / KANBAN

blockers
      ↓
BLOCKER PANEL

technical_state
      ↓
ARCHITECTURE GRAPH

changes
      ↓
PROJECT TIMELINE

knowledge_gaps
      ↓
RESEARCH QUEUE

startup_context
      ↓
PRODUCT CANVAS

pitch_context
      ↓
PITCH BUILDER
```

The UI should not need to run another LLM call just to decide what to display.

---

# 47. EVIDENCE CLICK CONTRACT

Every visualization item should be able to open its source.

Example:

```json
{
  "item_id": "task_001",

  "display": {
    "title": "Implement realtime transcription",
    "owner": "Yash",
    "status": "in_progress"
  },

  "evidence": {
    "utterance_ids": [
      "utt_042"
    ],

    "timestamp": {
      "start_seconds": 142.52,
      "end_seconds": 148.91
    }
  }
}
```

UI action:

```text
[View evidence]
       ↓
Transcript
       ↓
02:22
       ↓
Yash: "I'll implement realtime transcription."
```

---

# 48. MINIMUM VIABLE PROJECT INTELLIGENCE

For the hackathon demo, Person 2 does NOT need all possible skills.

The minimum useful version is:

```text
1. Project State
2. Work Allocation
3. Blockers
4. Technical State
5. Knowledge Gaps
```

Then:

```text
6. Changes
7. Startup Context
8. Pitch Context
```

can be added if time permits.

The first portion remains the centerpiece.

---

# 49. WHAT SHOULD NOT HAPPEN

CommonThread should NOT become:

```text
❌ generic meeting summarizer
❌ generic productivity tracker
❌ personality analyzer
❌ employee surveillance system
❌ automatic project manager
❌ arbitrary business evaluator
❌ AI that invents missing project information
```

The system should remain grounded in:

```text
CONVERSATION
   ↓
UNDERSTANDING
   ↓
CONNECTION
   ↓
PROJECT CONTINUITY
```

---

# 50. EDGE CASES — PERSON 1

## Multiple people speak simultaneously

If the system cannot reliably separate speakers:

```json
{
  "attribution_status": "uncertain",
  "speaker_confidence": 0.42
}
```

Do not force a name.

## Unknown speaker

```json
{
  "participant_id": null,
  "speaker_name": "Unknown",
  "attribution_status": "unknown"
}
```

## Language changes mid-sentence

Preserve:

```json
{
  "language": {
    "detected": "mixed"
  }
}
```

and retain the original transcription.

## Translation failure

Do not delete the original speech.

```json
{
  "translation": {
    "status": "failed"
  }
}
```

The original transcript remains valid.

## Network failure

Continue recording locally if the implementation supports it, or clearly mark the missing segment.

## Headphone failure

Show translated captions if available.

---

# 51. EDGE CASES — PERSON 2

## Ambiguous decision

Do not call it a decision.

Use:

```json
{
  "status": "uncertain"
}
```

## Suggested task without owner

```json
{
  "owner": null
}
```

## Deadline not discussed

```json
{
  "deadline": null
}
```

## Proposal rejected later

The final state should reflect the later explicit statement, while preserving the earlier evidence.

## Conflicting statements

Preserve both evidence references and flag the conflict.

```json
{
  "status": "conflict",
  "evidence": [
    "utt_100",
    "utt_131"
  ]
}
```

---

# 52. EDGE CASES — PERSON 3

The UI must visibly distinguish:

```text
CONFIRMED
UNCERTAIN
MISSING
BLOCKED
```

Never make an unknown field look like an AI-generated answer.

---

# 53. PROVIDER ARCHITECTURE

The JSON contracts are provider-independent.

Person 1 may use:

```text
OpenAI
+
other required speech / audio services
```

Person 2 may use:

```text
OpenAI
Gemini
or another agent framework
```

Person 3 may use:

```text
Next.js
React
any appropriate visualization library
```

The team must not couple the data contract to a specific model provider.

Bad:

```json
{
  "openai_response": {}
}
```

Good:

```json
{
  "original_text": "...",
  "confidence": 0.96
}
```

---

# 54. PERSON 1 DEFINITION OF DONE

Person 1 is done when:

```text
☐ Host can create a session
☐ One device captures the room
☐ Speech is transcribed
☐ Language is detected
☐ Speakers can be separated
☐ Participants can associate names with voices
☐ Speaker attribution has confidence
☐ Listener can join
☐ Listener selects language
☐ Translated captions work
☐ Translated audio reaches headphones
☐ Recording can stop
☐ Transcript can be finalized
☐ Speaker names can be corrected
☐ Final JSON matches this contract
```

---

# 55. PERSON 2 DEFINITION OF DONE

```text
☐ Accepts Person 1 final JSON
☐ Extracts project state
☐ Extracts explicit work ownership
☐ Extracts blockers
☐ Extracts technical state
☐ Extracts knowledge gaps
☐ Preserves evidence IDs
☐ Does not invent owners
☐ Does not invent deadlines
☐ Does not invent facts
☐ Template Writer marks missing information as not discussed
☐ Verifier flags unsupported claims in reports
☐ Reports from different templates share the same decisions, owners, and deadlines
☐ Produces deterministic structured JSON
☐ Can be consumed by Person 3
```

---

# 56. PERSON 3 DEFINITION OF DONE

```text
☐ Host interface works
☐ Listener interface works
☐ Session joining works
☐ Language selection works
☐ Live captions are visible
☐ Translation status is visible
☐ Final transcript is visible
☐ Project Intelligence dashboard works
☐ Evidence can be opened
☐ Team work can be visualized
☐ Blockers can be visualized
☐ Technical state can be visualized
☐ Demo flow is coherent
```

---

# 57. FINAL END-TO-END CONTRACT

```text
                    PERSON 1
             DURING-MEETING ENGINE
                       │
                       │
                       ▼
              FINAL SESSION JSON
                       │
                       │
                       ▼
              PERSON 2
       COMMONTHREAD PROJECT
            INTELLIGENCE
                       │
                       │
                       ▼
             PROJECT STATE JSON
                       │
                       │
                       ▼
              PERSON 3
            EXPERIENCE LAYER
                       │
                       ▼
                USER / DEMO
```

---

# 58. THE MOST IMPORTANT RULE

### Person 1 should optimize for:

**human connection + accurate conversation capture**

### Person 2 should optimize for:

**grounded project continuity**

### Person 3 should optimize for:

**clarity + interaction**

Do not allow the post-meeting intelligence layer to distract from the actual core innovation.

The product story remains:

```text
PEOPLE
  ↓
SPEAK
  ↓
UNDERSTAND EACH OTHER
  ↓
STAY IN THE SAME CONVERSATION
  ↓
PRESERVE WHAT MATTERED
  ↓
CONTINUE THE WORK
```

---

# 59. FINAL COMMONTHREAD ARCHITECTURE

```text
                         COMMONTHREAD
                              │
                              ▼
                ┌────────────────────────┐
                │  IN-PERSON CONVERSATION│
                │         ENGINE         │
                │      PERSON 1          │
                └────────────┬───────────┘
                             │
              ┌──────────────┴──────────────┐
              │                             │
              ▼                             ▼
       SAME LANGUAGE                  MULTILINGUAL
              │                             │
              │                     Translation
              │                     + Headphones
              │                             │
              └──────────────┬──────────────┘
                             ▼
                    FINALIZED TRANSCRIPT
                             │
                             ▼
             ┌────────────────────────────┐
             │ COMMONTHREAD PROJECT       │
             │ INTELLIGENCE               │
             │ PERSON 2                   │
             └─────────────┬──────────────┘
                           │
          ┌────────────────┼────────────────┐
          │                │                │
          ▼                ▼                ▼
       PROJECT           TEAM             BLOCKERS
        STATE           WORK             / RISKS
          │                │                │
          └────────────────┼────────────────┘
                           │
                  ┌────────┴────────┐
                  ▼                 ▼
              TECHNICAL          KNOWLEDGE
                STATE              GAPS
                  │                 │
                  └────────┬────────┘
                           ▼
                  PERSON 3 EXPERIENCE
                           │
          ┌────────────────┼────────────────┐
          ▼                ▼                ▼
       LIVE UI        INTELLIGENCE       OUTPUTS
                       DASHBOARD
          │                │                │
          └────────────────┼────────────────┘
                           ▼
                         USER
```

---

# 60. FINAL TEAM MANTRA

> **Person 1: Capture the conversation.**
>
> **Person 2: Preserve what matters.**
>
> **Person 3: Make it useful.**
>
> **CommonThread: Bring people into the same conversation.**

---

# 61. HANDOFF CHECKLIST

Before integrating:

### Person 1 → Person 2

Send:

```text
☐ finalized session JSON
☐ participant list
☐ transcript
☐ utterance IDs
☐ timestamps
☐ original language
☐ speaker attribution
☐ confidence
☐ translations
☐ evidence references
```

### Person 2 → Person 3

Send:

```text
☐ project state
☐ work allocation
☐ blockers
☐ technical state
☐ changes
☐ knowledge gaps
☐ startup context if present
☐ pitch context if present
☐ verified reports with source references and any flagged claims
☐ evidence index
```

### Person 3 → Demo

Show:

```text
1. People join
2. Conversation starts
3. One device captures
4. Listener receives translation
5. People continue talking
6. Meeting ends
7. Transcript is finalized
8. Project Intelligence appears
9. Evidence is opened
10. Team continues working
```

---

# 62. CORE PRODUCT STATEMENT

**CommonThread brings people together in the same physical conversation even when they speak different languages, then preserves the important parts of that conversation so the team can continue the work.**

**One conversation. Every contribution carried forward.**

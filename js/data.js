/* ReMind program content.
   Each week: two videos (watched in order across the whole program) and one worksheet.
   Durations are in seconds. Swap `src` in for real video files when they exist. */
window.REMIND_DATA = {
  images: {
    login: { src: 'assets/stock/login.jpg', focus: '35% center', alt: 'A woman reading a book at home' },
    complete: { src: 'assets/stock/complete.jpg', focus: 'center 30%', alt: 'A woman raising her arms in the sunshine' }
  },
  weeks: [
    {
      n: 1,
      image: { src: 'assets/stock/w1.jpg', small: 'assets/stock/w1-sm.jpg', focus: 'center 40%' },
      theme: 'Attention',
      summary: 'Notice where your focus goes, and practise gently bringing it back.',
      videos: [
        {
          title: 'Noticing your attention',
          duration: 444,
          about: 'Why attention drifts, and a simple way to notice it without judging yourself.',
          reflection: {
            title: 'Noticing your attention',
            body: 'Pick an everyday moment to notice where your attention goes. If it wanders, gently return to what you were doing.',
            affirmations: [
              'I can bring my attention back, one moment at a time.',
              'I can practise without expecting perfection.'
            ]
          }
        },
        {
          title: 'Making room for a pause',
          duration: 492,
          about: 'How a short pause between tasks can help you choose what comes next.',
          reflection: {
            title: 'Making room for a pause',
            body: 'Before starting a new task, take a moment to notice what you need. Then choose what you want to do next.',
            affirmations: [
              'I can give myself a moment to pause.',
              'I can take the next step at my own pace.'
            ]
          }
        }
      ],
      worksheet: {
        title: 'Attention log',
        minutes: 10,
        instructions: 'Over the next few days, write down a few moments when you noticed your attention drift. There are no right or wrong answers.',
        prompts: [
          'When did you notice your attention drift?',
          'What were you doing at the time?',
          'What helped you return to the task?',
          'One small pause I would like to try this week:'
        ]
      }
    },
    {
      n: 2,
      image: { src: 'assets/stock/w2.jpg', small: 'assets/stock/w2-sm.jpg', focus: 'center 50%' },
      theme: 'Memory',
      summary: 'Everyday strategies that make remembering easier.',
      videos: [
        {
          title: 'How memory works day to day',
          duration: 468,
          about: 'A plain-language look at how we store and recall everyday information.',
          reflection: {
            title: 'Linking new to known',
            body: 'When you learn something new today, connect it to something you already know: a place, a person or a picture.',
            affirmations: [
              'My memory responds to the care I give it.',
              'Forgetting sometimes is part of being human.'
            ]
          }
        },
        {
          title: 'Building memory cues',
          duration: 510,
          about: 'Set up routines and reminders so important things have a home.',
          reflection: {
            title: 'A home for important things',
            body: 'Choose one spot for your keys, glasses or phone. Each time you put them down, say the place out loud.',
            affirmations: [
              'Small routines can carry a big load.',
              'I can create cues that support me.'
            ]
          }
        }
      ],
      worksheet: {
        title: 'My memory toolkit',
        minutes: 10,
        instructions: 'List the things you most often misplace or forget, and choose a cue for each one.',
        prompts: [
          'Things I often forget or misplace:',
          'A cue or routine I could use for each:',
          'Where will I keep my reminders?',
          'How did it go by the end of the week?'
        ]
      }
    },
    {
      n: 3,
      image: { src: 'assets/stock/w3.jpg', small: 'assets/stock/w3-sm.jpg', focus: '30% center' },
      theme: 'Stress and calm',
      summary: 'Understand how stress affects thinking, and practise calming tools.',
      videos: [
        {
          title: 'Stress and the thinking brain',
          duration: 456,
          about: 'What stress does to focus and memory, and why calm helps you think clearly.',
          reflection: {
            title: 'Noticing tension',
            body: 'Scan from your shoulders down to your hands. Notice any tightness and let it soften as you breathe out.',
            affirmations: [
              'I can notice stress without being carried away by it.',
              'Calm is a skill I am building.'
            ]
          }
        },
        {
          title: 'A calming breath',
          duration: 432,
          about: 'A short breathing practice you can use anywhere.',
          reflection: {
            title: 'A slower exhale',
            body: 'Breathe in for a count of four and out for a count of six. Repeat three times whenever you switch tasks.',
            affirmations: [
              'My breath is always with me.',
              'I can slow down when I need to.'
            ]
          }
        }
      ],
      worksheet: {
        title: 'My calm plan',
        minutes: 12,
        instructions: 'Think about the moments that feel most stressful in a typical week, and plan one calming step for each.',
        prompts: [
          'Moments in my week that feel stressful:',
          'What I notice in my body at those times:',
          'One calming step I will try:',
          'Who or what helps me feel steady?'
        ]
      }
    },
    {
      n: 4,
      image: { src: 'assets/stock/w4.jpg', small: 'assets/stock/w4-sm.jpg', focus: 'center 60%' },
      theme: 'Sleep and rest',
      summary: 'How rest supports the mind, and routines that make it easier.',
      videos: [
        {
          title: 'Why rest matters for the mind',
          duration: 480,
          about: 'The link between sleep, mood and memory.',
          reflection: {
            title: 'Winding down',
            body: 'An hour before bed, dim the lights and put one screen away. Notice how your evening feels.',
            affirmations: [
              'Rest is part of looking after my mind.',
              'I can let the day settle.'
            ]
          }
        },
        {
          title: 'Restful routines',
          duration: 498,
          about: 'Simple morning and evening habits that support better rest.',
          reflection: {
            title: 'Your morning anchor',
            body: 'Get some daylight within an hour of waking, by a window or on a short walk.',
            affirmations: [
              'Each morning is a fresh start.',
              'Gentle routines help me feel ready.'
            ]
          }
        }
      ],
      worksheet: {
        title: 'Sleep diary',
        minutes: 8,
        instructions: 'For a few nights, note when you went to bed, when you woke and how rested you felt.',
        prompts: [
          'What time did I go to bed and wake up?',
          'How rested did I feel, from 1 to 5?',
          'What helped me wind down?',
          'One change I would like to keep:'
        ]
      }
    },
    {
      n: 5,
      image: { src: 'assets/stock/w5.jpg', small: 'assets/stock/w5-sm.jpg', focus: 'center 70%' },
      theme: 'Movement and connection',
      summary: 'Gentle movement and time with others both help keep the mind active.',
      videos: [
        {
          title: 'Moving for a healthy brain',
          duration: 462,
          about: 'Why light, regular movement is good for thinking.',
          reflection: {
            title: 'Movement snacks',
            body: 'After sitting for a while, add two minutes of gentle movement: stand, stretch or walk to a window.',
            affirmations: [
              'Every bit of movement counts.',
              'I can move in ways that feel good to me.'
            ]
          }
        },
        {
          title: 'Staying connected',
          duration: 474,
          about: 'How conversation and company keep the mind engaged.',
          reflection: {
            title: 'Reaching out',
            body: 'Think of one person you enjoy talking with. Send them a short message or plan a call this week.',
            affirmations: [
              'My connections matter.',
              'Reaching out is a kindness to us both.'
            ]
          }
        }
      ],
      worksheet: {
        title: 'Connection map',
        minutes: 10,
        instructions: 'Map the people and activities that keep you active and connected.',
        prompts: [
          'People I enjoy spending time with:',
          'Activities that get me moving:',
          'One person I will contact this week:',
          'One new activity I would like to try:'
        ]
      }
    },
    {
      n: 6,
      image: { src: 'assets/stock/w6.jpg', small: 'assets/stock/w6-sm.jpg', focus: 'center 35%' },
      theme: 'Keeping it going',
      summary: 'Look back on what helped, and plan how to carry it forward.',
      videos: [
        {
          title: 'Looking back on your progress',
          duration: 450,
          about: 'A look back over the past five weeks.',
          reflection: {
            title: 'What helped most',
            body: 'Look back over the past five weeks. Which small practice made the biggest difference for you?',
            affirmations: [
              'I have grown more than I realise.',
              'Small steps add up.'
            ]
          }
        },
        {
          title: 'Your plan for the months ahead',
          duration: 504,
          about: 'Choose the practices you want to keep, and build them into your week.',
          reflection: {
            title: 'Carrying it forward',
            body: 'Pick two practices to keep. Decide when and where each one will happen in your week.',
            affirmations: [
              'I know what helps me.',
              'I can keep going, one week at a time.'
            ]
          }
        }
      ],
      worksheet: {
        title: 'My ongoing plan',
        minutes: 12,
        instructions: 'Write down the practices you want to keep, and when you will do them.',
        prompts: [
          'The practices that helped me most:',
          'When and where I will do them:',
          'What might get in the way, and how I will handle it:',
          'A note to myself for the months ahead:'
        ]
      }
    }
  ]
};

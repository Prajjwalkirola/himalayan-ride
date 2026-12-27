const indianNumber = /^\+91[6-9]\d{9}$/;
const phone = import.meta.env.PUBLIC_BUSINESS_PHONE?.trim();
const whatsapp = import.meta.env.PUBLIC_BUSINESS_WHATSAPP?.trim();
const email = import.meta.env.PUBLIC_BUSINESS_EMAIL?.trim();

export const business = {
  name: 'Laadli Travels',
  location: 'Bhimtal / Nainital, Uttarakhand',
  vehicle: 'Toyota Innova Crysta',
  phone: phone && indianNumber.test(phone) ? phone : null,
  whatsapp: whatsapp && indianNumber.test(whatsapp) ? whatsapp : null,
  email:
    email && /^[^\s@?&#<>,;]+@[^\s@?&#<>,;]+\.[^\s@?&#<>,;]+$/.test(email)
      ? email
      : null,
} as const;

export const whatsappMessage =
  'Hello Laadli Travels! I would like to inquire about your travel and car rental services. Please share more details.';

export const whatsappLink = business.whatsapp
  ? `https://wa.me/${business.whatsapp.slice(1)}?text=${encodeURIComponent(whatsappMessage)}`
  : null;

export const navigation = [
  ['Home', '/'],
  ['Our Vehicle', '/vehicle'],
  ['Services', '/services'],
  ['Popular Routes', '/routes'],
  ['Book Now', '/booking'],
  ['Testimonials', '/#testimonials'],
  ['Contact Us', '/contact'],
  ['Tour Packages', '/packages'],
  ['Photography', '/photography'],
  ['Find My Booking', '/find-booking'],
  ['Admin Login', '/admin'],
] as const;

export const services = [
  {
    slug: 'sightseeing',
    title: 'Local Sightseeing',
    short: 'Bhimtal, Nainital & nearby',
    description:
      'Plan a day around the lakes, markets and viewpoints of the Kumaon hills, with pickup and stops arranged for your group.',
  },
  {
    slug: 'outstation',
    title: 'Outstation Trips',
    short: 'One-way and round trips',
    description:
      'Arrange a trip from the Bhimtal–Nainital area to another city, with your pickup, stops and return plans agreed in advance.',
  },
  {
    slug: 'transfers',
    title: 'Airport & Railway Transfers',
    short: 'Station and airport pickups',
    description:
      'Include your station or airport and arrival time when planning a pickup. Kathgodam and Pantnagar are possible transfer points.',
  },
  {
    slug: 'family',
    title: 'Family & Group Travel',
    short: 'Comfortable rides for your group',
    description:
      'Plan a journey for your family or group. Share the number of travellers and luggage requirements to confirm suitability.',
  },
  {
    slug: 'photography',
    title: 'Photography & Videography',
    short: 'Couples, families & travel',
    description:
      'Plan a couple, family, pre-wedding or travel shoot at a location along your route.',
  },
  {
    slug: 'travel-films',
    title: 'Travel Films',
    short: 'Cinematic reels & films',
    description:
      'Capture your Uttarakhand trip with a cinematic reel, a scenic video or a personal travel film for you and your companions.',
  },
] as const;

export const destinations = [
  {
    slug: 'nainital',
    name: 'Nainital',
    type: 'Lakeside sightseeing',
    alt: 'Naini Lake and the town of Nainital between forested hills',
    description:
      'Explore the town around Naini Lake, from Mall Road and the lakeside to higher viewpoints. Tell us where you would like to stop when planning your ride.',
    author: 'Harshit SR',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    source:
      'https://commons.wikimedia.org/wiki/File:A_Panorama_of_Nainital.jpg',
  },
  {
    slug: 'bhimtal',
    name: 'Bhimtal',
    type: 'Lake & hill views',
    alt: 'Colourful boats moored on Bhimtal Lake beneath misty hills',
    description:
      'Spend time by Bhimtal Lake or combine your ride with nearby stops in the lake district. Share your pickup point and the places you want to visit.',
    author: 'Cruze17',
    license: 'CC BY-SA 3.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
    source:
      'https://commons.wikimedia.org/wiki/File:Landscape_view_of_Bhimtal.jpg',
  },
  {
    slug: 'mukteshwar',
    name: 'Mukteshwar',
    type: 'Hilltop getaway',
    alt: 'Forested hills and valley seen from Mukteshwar',
    description:
      'Plan a hilltop outing to Mukteshwar for forest walks and mountain views. Visibility and road conditions vary with the weather.',
    author: 'Dipansha Maroo',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Mukteshwar_hills.jpg',
  },
  {
    slug: 'ranikhet',
    name: 'Ranikhet',
    type: 'Forest & mountain roads',
    alt: 'Hills in the Ranikhet area of Uttarakhand',
    description:
      'Visit Ranikhet for its wooded roads and quieter hill scenery. Share your preferred stops for a day trip or an overnight itinerary.',
    author: 'Suraj joshi88',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Ranikhet,_uttrakhand.jpg',
  },
  {
    slug: 'kausani',
    name: 'Kausani',
    type: 'Himalayan panoramas',
    alt: 'Snow-covered Himalayan peaks seen from Kausani',
    description:
      'Choose Kausani for views across the Himalayan ranges when the weather is clear. Include an estimated return and any overnight stops in your plan.',
    author: 'DrSRai',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    source:
      'https://commons.wikimedia.org/wiki/File:View_of_snow-peaks_of_Himalayas.jpg',
  },
  {
    slug: 'jim-corbett',
    name: 'Jim Corbett',
    type: 'Forest & wildlife',
    alt: 'A Bengal tiger in the Dhikala area of Jim Corbett National Park',
    description:
      'Arrange road travel to the Corbett area and confirm the destination or entry gate before leaving. Park access and safaris have their own booking arrangements.',
    author: 'Ranjith Kumar',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Tiger_of_Dhikala.jpg',
  },
  {
    slug: 'kainchi-dham',
    name: 'Kainchi Dham',
    type: 'Spiritual journeys',
    alt: 'Red temple spires at Kainchi Dham against forested hills',
    description:
      'Plan a visit to Kainchi Dham and nearby temples, with travel dates and stops agreed in advance.',
    author: 'Nickk Bisht',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    source:
      'https://commons.wikimedia.org/wiki/File:Kainchi_Dhaam_Neem_Karoli_Temple.jpg',
  },
  {
    slug: 'rishikesh',
    name: 'Rishikesh',
    type: 'Ganga & spiritual journeys',
    alt: 'Ram Jhula suspension bridge over the Ganges in Rishikesh',
    description:
      'Plan a journey to Rishikesh for Ganga Aarti, sightseeing and experiences suited to your group.',
    author: 'Yuval Elias',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    source:
      'https://commons.wikimedia.org/wiki/File:Ram_Jhula_over_the_Ganges,_Rishikesh,_August_2024.jpg',
  },
] as const;

export const faq = [
  [
    'How do I book a ride?',
    'Submit your pickup, destination, travel dates and passenger count through our online booking form. The owner will review your request and contact you.',
  ],
  [
    'How is vehicle availability confirmed?',
    'Submit your preferred travel dates to request availability. Your reservation is confirmed only after owner approval.',
  ],
  [
    'How do I get a fare quotation?',
    'A fare depends on the itinerary, timings and pickup details. The owner can provide a quote once those details are agreed.',
  ],
  [
    'Can I choose my pickup location?',
    'Yes. Enter a hotel, station, landmark or other location. The owner will confirm the exact pickup point.',
  ],
  [
    'How do I cancel?',
    'Contact the owner with your booking details. The terms agreed at confirmation determine any cancellation charges.',
  ],
  [
    'Which payment methods are accepted?',
    'Confirm the available methods and payment terms with the owner before agreeing to a ride. This site does not take payments.',
  ],
  [
    'How many passengers can travel?',
    'Confirm the verified passenger capacity (excluding the driver) and luggage requirements for your selected vehicle with the owner.',
  ],
  [
    'Are outstation trips available?',
    'One-way and round trips can be arranged from the Bhimtal–Nainital area, subject to availability and itinerary confirmation.',
  ],
] as const;

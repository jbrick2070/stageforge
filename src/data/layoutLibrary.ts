import type { EasyRecipe } from './easyBuild';

export interface LayoutPreset {
  id: string;
  title: string;
  category: string;
  description: string;
  recipe: EasyRecipe;
}

// Original StageForge layouts. Keep these self-contained and independent of network or media files.

export const FAVOURITE_LAYOUT_IDS = [
  'celestial-harbor',
  'amber-room',
  'grid-tunnel',
  'kelp-forest',
  'drum-cage',
  'prize-night',
  'strings-in-the-round',
  'mirror-booths',
  'skyline',
  'candlelight-ensemble',
  'theatre-in-three-parts',
  'runway-loop',
] as const;

export const LAYOUT_LIBRARY: readonly LayoutPreset[] = [
  // Essentials
  {
    id: "amber-room", title: "Amber Room", category: "Essentials",
    description: "Six warm washes in a small listening room",
    recipe: {"v":1,"room":"club","truss":"straight","stage":"plain","heightM":4,"widthM":6,"rows":["w..w.w..w","..w...w.."],"floor":".........","crowd":0.3,"mood":3,"haze":0,"name":"Amber Room"},
  },
  {
    id: "jade-corner", title: "Jade Corner", category: "Essentials",
    description: "Two angled bars and a pair of edge lights",
    recipe: {"v":1,"room":"club","truss":"v","stage":"plain","heightM":4,"widthM":8,"rows":["b...w...b","w.w...w.w"],"floor":"p.......p","crowd":0.45,"mood":1,"haze":0.35,"name":"Jade Corner"},
  },
  {
    id: "after-hours", title: "After Hours", category: "Essentials",
    description: "Short, broad thrust for a late club set",
    recipe: {"v":1,"room":"club","truss":"straight","stage":"thrust","heightM":4,"widthM":10,"rows":["b.b...b.b",".w.w.w.w."],"floor":"p.p...p.p","crowd":0.65,"mood":7,"haze":0.35,"name":"After Hours"},
  },
  {
    id: "dark-halo", title: "Dark Halo", category: "Essentials",
    description: "Four compass beams on a circular rig",
    recipe: {"v":1,"room":"warehouse","truss":"ring","stage":"plain","heightM":7,"widthM":12,"rows":["bwwbwwbwwbww"],"floor":"p.......p","crowd":0.35,"mood":4,"haze":0.35,"name":"Dark Halo"},
  },
  {
    id: "assembly-line", title: "Assembly Line", category: "Essentials",
    description: "Three staggered rows across a warehouse",
    recipe: {"v":1,"room":"warehouse","truss":"straight","stage":"plain","heightM":6,"widthM":14,"rows":["b.b.b.b.b",".w..w..w.","b.b...b.b"],"floor":"..p...p..","crowd":0.75,"mood":0,"haze":0.35,"name":"Assembly Line"},
  },
  {
    id: "forked-path", title: "Forked Path", category: "Essentials",
    description: "Parallel catwalks leave a central aisle",
    recipe: {"v":2,"room":"warehouse","truss":"v","stage":"plain","heightM":8,"widthM":16,"rows":["b..b.b..b","w.w.w.w.w"],"floor":".........","crowd":0.5,"mood":2,"haze":0.35,"name":"Forked Path","pieces":[[1,"c",-400,600,200,400,0],[2,"c",400,600,200,400,0]]},
  },
  {
    id: "portrait-lane", title: "Portrait Lane", category: "Essentials",
    description: "Portrait runway with two banks of washes",
    recipe: {"v":1,"room":"arena","truss":"straight","stage":"runway","heightM":8,"widthM":14,"rows":["b...b...b","w.w.w.w.w",".w.w.w.w."],"floor":".........","crowd":0.55,"mood":3,"haze":0.35,"name":"Portrait Lane"},
  },
  {
    id: "side-by-side", title: "Side by Side", category: "Essentials",
    description: "A duet on matching raised platforms",
    recipe: {"v":2,"room":"arena","truss":"v","stage":"plain","heightM":9,"widthM":18,"rows":["b.b.b.b.b","ww.w.w.ww"],"floor":"p.......p","crowd":0.45,"mood":5,"haze":0.35,"name":"Side by Side","pieces":[[1,"b",-500,-150,300,200,60],[2,"b",500,-150,300,200,60]],"sides":true},
  },
  {
    id: "orbit-stage", title: "Orbit Stage", category: "Essentials",
    description: "Circular truss over a stepped apron",
    recipe: {"v":2,"room":"arena","truss":"ring","stage":"thrust","heightM":9,"widthM":20,"rows":["bwbwbwbwbwbw"],"floor":"p.p...p.p","crowd":0.85,"mood":6,"haze":0.35,"name":"Orbit Stage","pieces":[[1,"b",0,900,400,200,0]]},
  },
  {
    id: "daylight-set", title: "Daylight Set", category: "Essentials",
    description: "Wide front wash with a clear daytime view",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"plain","heightM":10,"widthM":16,"rows":["w.w.w.w.w","b..b.b..b","w.w.w.w.w"],"floor":".........","crowd":0.55,"mood":1,"haze":0.35,"name":"Daylight Set","sides":true},
  },
  {
    id: "long-exposure", title: "Long Exposure", category: "Essentials",
    description: "A narrow walk opens to a T-shaped turn",
    recipe: {"v":2,"room":"festival","truss":"v","stage":"runway","heightM":11,"widthM":24,"rows":["b.b.b.b.b","w.w...w.w","b..w.w..b"],"floor":"p.p...p.p","crowd":0.8,"mood":4,"haze":0.3,"name":"Long Exposure","pieces":[[1,"b",-220,1100,200,200,0],[2,"b",220,1100,200,200,0]],"sides":true},
  },
  {
    id: "wide-horizon", title: "Wide Horizon", category: "Essentials",
    description: "Elevated backline, central booth and thrust",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"thrust","heightM":12,"widthM":26,"rows":["b.b.b.b.b","wbw...wbw","ww.w.w.ww"],"floor":"p..p.p..p","crowd":1,"mood":0,"haze":0.35,"name":"Wide Horizon","pieces":[[1,"b",-850,-250,400,300,80],[2,"b",850,-250,400,300,80],[3,"r",0,0,600,300,40]],"sides":true},
  },
  // Intimate rooms
  {
    id: "open-mic", title: "Open Mic", category: "Intimate rooms",
    description: "Single wash bar and a short center apron",
    recipe: {"v":2,"room":"club","truss":"straight","stage":"plain","heightM":4,"widthM":6,"rows":["w...w...w"],"floor":".........","crowd":0.35,"mood":3,"haze":0,"name":"Open Mic","pieces":[[1,"b",0,290,300,100,0]]},
  },
  {
    id: "corner-stage", title: "Corner Stage", category: "Intimate rooms",
    description: "Off-center apron for a soloist",
    recipe: {"v":2,"room":"club","truss":"straight","stage":"plain","heightM":4,"widthM":7,"rows":["w.b...b.w"],"floor":".........","crowd":0.35,"mood":7,"haze":0.35,"name":"Corner Stage","pieces":[[1,"b",-200,340,200,200,0]]},
  },
  {
    id: "coffeehouse-duo", title: "Coffeehouse Duo", category: "Intimate rooms",
    description: "Close duet platforms on either side of the booth",
    recipe: {"v":2,"room":"club","truss":"v","stage":"plain","heightM":4,"widthM":8,"rows":["..ww.ww.."],"floor":".........","crowd":0.35,"mood":3,"haze":0,"name":"Coffeehouse Duo","pieces":[[1,"b",-300,0,150,200,20],[2,"b",300,0,150,200,20]]},
  },
  {
    id: "listening-loft", title: "Listening Loft", category: "Intimate rooms",
    description: "Rear shelf for a small backing ensemble",
    recipe: {"v":2,"room":"club","truss":"straight","stage":"plain","heightM":4,"widthM":10,"rows":["w.b.w.b.w"],"floor":".........","crowd":0.35,"mood":0,"haze":0.35,"name":"Listening Loft","pieces":[[1,"b",0,-125,600,150,40]]},
  },
  {
    id: "piano-bar", title: "Piano Bar", category: "Intimate rooms",
    description: "A single raised piano position at one side",
    recipe: {"v":2,"room":"club","truss":"straight","stage":"plain","heightM":4,"widthM":9,"rows":["w.w.w.w.w"],"floor":".........","crowd":0.35,"mood":2,"haze":0,"name":"Piano Bar","pieces":[[1,"b",-315,0,200,300,40]]},
  },
  {
    id: "story-circle", title: "Story Circle", category: "Intimate rooms",
    description: "Low ring over a storyteller’s apron",
    recipe: {"v":2,"room":"club","truss":"ring","stage":"thrust","heightM":4,"widthM":8,"rows":["wwb.wwb.wwb."],"floor":".........","crowd":0.35,"mood":3,"haze":0.35,"name":"Story Circle","pieces":[[1,"b",300,290,100,100,0],[2,"b",-300,290,100,100,0]]},
  },
  {
    id: "blues-porch", title: "Blues Porch", category: "Intimate rooms",
    description: "Wide porch with two short forward steps",
    recipe: {"v":2,"room":"club","truss":"v","stage":"plain","heightM":4,"widthM":10,"rows":["b..www..b"],"floor":".........","crowd":0.35,"mood":5,"haze":0.35,"name":"Blues Porch","pieces":[[1,"b",0,325,800,150,0],[2,"b",-300,450,200,100,0],[3,"b",300,450,200,100,0]]},
  },
  {
    id: "strings-in-the-round", title: "Strings in the Round", category: "Intimate rooms",
    description: "Ring truss and four raised corners",
    recipe: {"v":2,"room":"club","truss":"ring","stage":"plain","heightM":4,"widthM":10,"rows":["b.wb.wb.wb.w"],"floor":".........","crowd":0.35,"mood":6,"haze":0.35,"name":"Strings in the Round","pieces":[[1,"b",-350,125,200,150,20],[2,"b",350,125,200,150,20],[3,"b",-350,-125,200,150,20],[4,"b",350,-125,200,150,20]]},
  },
  {
    id: "poetry-corner", title: "Poetry Corner", category: "Intimate rooms",
    description: "Short thrust with one extra reading position",
    recipe: {"v":2,"room":"club","truss":"straight","stage":"thrust","heightM":4,"widthM":6,"rows":["b.w.w.w.b"],"floor":".........","crowd":0.35,"mood":7,"haze":0.35,"name":"Poetry Corner","pieces":[[1,"w",-400,0,200,200,0]]},
  },
  {
    id: "acoustic-pair", title: "Acoustic Pair", category: "Intimate rooms",
    description: "Split apron leaves the center open",
    recipe: {"v":2,"room":"club","truss":"v","stage":"plain","heightM":4,"widthM":9,"rows":["..w.w.w..","w..www..w"],"floor":".........","crowd":0.35,"mood":3,"haze":0,"name":"Acoustic Pair","pieces":[[1,"c",-250,315,250,150,0],[2,"c",250,315,250,150,0]]},
  },
  {
    id: "small-comedy-room", title: "Small Comedy Room", category: "Intimate rooms",
    description: "A tight T stage for a comedian",
    recipe: {"v":2,"room":"club","truss":"straight","stage":"plain","heightM":4,"widthM":7,"rows":["b..www..b"],"floor":".........","crowd":0.35,"mood":3,"haze":0.35,"name":"Small Comedy Room","pieces":[[1,"b",0,315,200,150,0],[2,"b",0,490,400,200,0]]},
  },
  {
    id: "midnight-trio", title: "Midnight Trio", category: "Intimate rooms",
    description: "Central riser between low side platforms",
    recipe: {"v":2,"room":"club","truss":"ring","stage":"plain","heightM":4,"widthM":10,"rows":["w..w..w..w.."],"floor":"p.......p","crowd":0.35,"mood":1,"haze":0.1,"name":"Midnight Trio","pieces":[[1,"r",0,50,400,200,20],[2,"b",-350,0,200,200,40],[3,"b",350,0,200,200,40]]},
  },
  // Live bands
  {
    id: "backline-club", title: "Backline Club", category: "Live bands",
    description: "Raised drum line with short side wings",
    recipe: {"v":2,"room":"club","truss":"straight","stage":"plain","heightM":4,"widthM":10,"rows":["..ww.ww..","b..b.b..b","w...w...w"],"floor":"p.p...p.p","crowd":0.35,"mood":2,"haze":0.35,"name":"Backline Club","pieces":[[1,"b",0,-125,400,150,40],[2,"w",-575,0,150,200,0],[3,"w",575,0,150,200,0]]},
  },
  {
    id: "two-guitar-leads", title: "Two Guitar Leads", category: "Live bands",
    description: "Side risers that step down toward the thrust",
    recipe: {"v":2,"room":"warehouse","truss":"v","stage":"thrust","heightM":7.5,"widthM":12,"rows":["b.b...b.b","w.w...w.w"],"floor":".p.....p.","crowd":0.55,"mood":0,"haze":0.35,"name":"Two Guitar Leads","pieces":[[1,"b",-450,0,250,300,60],[2,"b",450,0,250,300,60],[3,"b",-450,200,250,100,20],[4,"b",450,200,250,100,20]]},
  },
  {
    id: "horn-section", title: "Horn Section", category: "Live bands",
    description: "Staggered brass shelves facing a solo apron",
    recipe: {"v":2,"room":"arena","truss":"straight","stage":"plain","heightM":9.5,"widthM":16,"rows":["w.w.w.w.w","b.b.b.b.b","..ww.ww.."],"floor":"p..p.p..p","crowd":0.7,"mood":3,"haze":0.35,"name":"Horn Section","pieces":[[1,"b",0,-300,700,100,80],[2,"b",0,-200,700,100,40],[3,"b",-300,500,300,200,0]]},
  },
  {
    id: "drum-cage", title: "Drum Cage", category: "Live bands",
    description: "One raised drum island under a ring",
    recipe: {"v":2,"room":"warehouse","truss":"ring","stage":"plain","heightM":9,"widthM":14,"rows":["bw.bw.bw.bw."],"floor":"p.......p","crowd":0.55,"mood":5,"haze":0.35,"name":"Drum Cage","pieces":[[1,"b",0,-200,400,200,80],[2,"w",-800,0,200,200,20],[3,"w",800,0,200,200,20]]},
  },
  {
    id: "indie-twin-set", title: "Indie Twin Set", category: "Live bands",
    description: "Opposite risers and two short finger stages",
    recipe: {"v":2,"room":"warehouse","truss":"v","stage":"plain","heightM":9,"widthM":14,"rows":[".b.b.b.b.","w.w.w.w.w"],"floor":"..p...p..","crowd":0.55,"mood":7,"haze":0.35,"name":"Indie Twin Set","pieces":[[1,"b",-400,-100,300,300,40],[2,"b",400,-100,300,300,40],[3,"c",-400,450,200,200,0],[4,"c",400,450,200,200,0]]},
  },
  {
    id: "gospel-steps", title: "Gospel Steps", category: "Live bands",
    description: "Tiered choir behind a low soloist platform",
    recipe: {"v":2,"room":"arena","truss":"straight","stage":"thrust","heightM":11,"widthM":18,"rows":["ww.w.w.ww","b..bbb..b","ww..w..ww"],"floor":"p.p...p.p","crowd":0.7,"mood":3,"haze":0.35,"name":"Gospel Steps","pieces":[[1,"b",0,-350,800,100,120],[2,"b",0,-250,800,100,80],[3,"b",0,-150,800,100,40],[4,"b",0,600,400,200,20]]},
  },
  {
    id: "arena-rock-grid", title: "Arena Rock Grid", category: "Live bands",
    description: "Three full bars, wide backline and side walks",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"thrust","heightM":12,"widthM":22,"rows":["bb.b.b.bb",".w.w.w.w.","..b.b.b.."],"floor":".p.....p.","crowd":0.85,"mood":2,"haze":0.35,"name":"Arena Rock Grid","pieces":[[1,"b",0,-450,800,100,120],[2,"b",0,-350,800,100,60],[3,"w",-1250,0,300,500,0],[4,"w",1250,0,300,500,0],[5,"c",-700,750,200,400,0],[6,"c",700,750,200,400,0]],"sides":true},
  },
  {
    id: "jam-band-bay", title: "Jam Band Bay", category: "Live bands",
    description: "A ring with a shallow U of raised decks",
    recipe: {"v":2,"room":"arena","truss":"ring","stage":"plain","heightM":11,"widthM":18,"rows":["wbwwbwwbwwbw"],"floor":"p..p.p..p","crowd":0.7,"mood":1,"haze":0.35,"name":"Jam Band Bay","pieces":[[1,"b",0,-250,800,200,60],[2,"b",-500,0,200,500,40],[3,"b",500,0,200,500,40]]},
  },
  {
    id: "punk-club", title: "Punk Club", category: "Live bands",
    description: "Shallow wall-to-wall apron with a side step",
    recipe: {"v":2,"room":"club","truss":"straight","stage":"plain","heightM":4,"widthM":8,"rows":["b.b...b.b","w.w...w.w"],"floor":"p.......p","crowd":0.35,"mood":5,"haze":0.35,"name":"Punk Club","pieces":[[1,"b",0,290,800,100,0],[2,"b",300,440,200,200,0]]},
  },
  {
    id: "double-bill", title: "Double Bill", category: "Live bands",
    description: "Two large backline stages for alternating acts",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"plain","heightM":12,"widthM":24,"rows":["b..b.b..b","..w.w.w..","b.......b"],"floor":"..p...p..","crowd":0.85,"mood":4,"haze":0.35,"name":"Double Bill","pieces":[[1,"b",-650,-200,700,500,80],[2,"b",650,-200,700,500,80],[3,"c",-650,700,500,200,0],[4,"c",650,700,500,200,0]],"sides":true},
  },
  {
    id: "blues-crossroads", title: "Blues Crossroads", category: "Live bands",
    description: "Cross-shaped walk with two musician perches",
    recipe: {"v":2,"room":"arena","truss":"v","stage":"plain","heightM":9.5,"widthM":16,"rows":["b.......b","w..www..w","..b...b.."],"floor":"p.......p","crowd":0.7,"mood":0,"haze":0.35,"name":"Blues Crossroads","pieces":[[1,"c",0,700,200,600,0],[2,"b",-250,700,300,200,0],[3,"b",250,700,300,200,0],[4,"b",-600,0,200,200,40],[5,"b",600,0,200,200,40]]},
  },
  {
    id: "stadium-singalong", title: "Stadium Singalong", category: "Live bands",
    description: "Flared runway, risers and outboard wings",
    recipe: {"v":2,"room":"festival","truss":"v","stage":"runway","heightM":12,"widthM":26,"rows":["w.w...w.w","..b...b..","w.w.w.w.w"],"floor":"..p...p..","crowd":0.85,"mood":6,"haze":0.35,"name":"Stadium Singalong","pieces":[[1,"b",-320,1100,400,200,0],[2,"b",320,1100,400,200,0],[3,"b",-900,-200,500,400,80],[4,"b",900,-200,500,400,80],[5,"w",-1400,0,200,500,0],[6,"w",1400,0,200,500,0]],"sides":true},
  },
  // Dance & theatre
  {
    id: "ballet-wings", title: "Ballet Wings", category: "Dance & theatre",
    description: "Three pairs of entrances flank an open floor",
    recipe: {"v":2,"room":"arena","truss":"straight","stage":"plain","heightM":11,"widthM":18,"rows":["w..w.w..w","b.b...b.b","w...w...w"],"floor":".........","crowd":0.7,"mood":3,"haze":0.35,"name":"Ballet Wings","pieces":[[1,"w",-1000,-300,200,200,0],[2,"w",1000,-300,200,200,0],[3,"w",-1000,0,200,200,0],[4,"w",1000,0,200,200,0],[5,"w",-1000,300,200,200,0],[6,"w",1000,300,200,200,0]]},
  },
  {
    id: "tap-staircase", title: "Tap Staircase", category: "Dance & theatre",
    description: "Three stepped tap platforms at each edge",
    recipe: {"v":2,"room":"warehouse","truss":"v","stage":"plain","heightM":9,"widthM":14,"rows":["w.w...w.w","w.w.w.w.w"],"floor":".........","crowd":0.55,"mood":0,"haze":0.2,"name":"Tap Staircase","pieces":[[1,"b",-500,-200,300,150,60],[2,"b",500,-200,300,150,60],[3,"b",-500,-50,300,150,40],[4,"b",500,-50,300,150,40],[5,"b",-500,100,300,150,20],[6,"b",500,100,300,150,20]]},
  },
  {
    id: "contemporary-solo", title: "Contemporary Solo", category: "Dance & theatre",
    description: "A square performance island projects from the deck",
    recipe: {"v":2,"room":"warehouse","truss":"ring","stage":"plain","heightM":7.5,"widthM":12,"rows":["bw.bw.bw.bw."],"floor":"p.......p","crowd":0.55,"mood":7,"haze":0.35,"name":"Contemporary Solo","pieces":[[1,"b",100,500,400,400,0]]},
  },
  {
    id: "dance-battle", title: "Dance Battle", category: "Dance & theatre",
    description: "Facing teams enter via separate side runways",
    recipe: {"v":2,"room":"arena","truss":"v","stage":"plain","heightM":9.5,"widthM":16,"rows":[".b.b.b.b.","w..w.w..w",".b.b.b.b."],"floor":"..p...p..","crowd":0.7,"mood":5,"haze":0.35,"name":"Dance Battle","pieces":[[1,"c",-500,675,300,550,0],[2,"c",500,675,300,550,0],[3,"b",0,500,600,200,0]]},
  },
  {
    id: "masked-entrance", title: "Masked Entrance", category: "Dance & theatre",
    description: "A single arch frames the entrance",
    recipe: {"v":2,"room":"warehouse","truss":"straight","stage":"thrust","heightM":7.5,"widthM":12,"rows":["w.w.w.w.w"],"floor":".........","crowd":0.55,"mood":3,"haze":0,"name":"Masked Entrance","pieces":[[1,"a",0,-165,80,0,0]]},
  },
  {
    id: "theatre-in-three-parts", title: "Theatre in Three Parts", category: "Dance & theatre",
    description: "Three levels across the back of the stage",
    recipe: {"v":2,"room":"arena","truss":"straight","stage":"plain","heightM":11,"widthM":20,"rows":["w.w...w.w","bb.b.b.bb","ww..w..ww"],"floor":".p.....p.","crowd":0.7,"mood":1,"haze":0.35,"name":"Theatre in Three Parts","pieces":[[1,"b",-600,-200,400,300,40],[2,"b",0,-250,600,200,100],[3,"b",600,-200,400,300,80]]},
  },
  {
    id: "curtain-call", title: "Curtain Call", category: "Dance & theatre",
    description: "Sweeping steps under a portal arch",
    recipe: {"v":2,"room":"arena","truss":"v","stage":"thrust","heightM":9.5,"widthM":16,"rows":["..b.b.b..",".w.w.w.w."],"floor":"p..p.p..p","crowd":0.7,"mood":2,"haze":0.35,"name":"Curtain Call","pieces":[[1,"b",-550,200,300,200,20],[2,"b",550,200,300,200,20],[3,"a",0,-230,110,0,0]]},
  },
  {
    id: "side-gallery", title: "Side Gallery", category: "Dance & theatre",
    description: "A narrow side extension turns across the front",
    recipe: {"v":2,"room":"warehouse","truss":"straight","stage":"plain","heightM":9,"widthM":14,"rows":["w.b.w.b.w"],"floor":".........","crowd":0.55,"mood":3,"haze":0.35,"name":"Side Gallery","pieces":[[1,"c",-500,550,200,400,0],[2,"b",-200,850,800,200,0]]},
  },
  {
    id: "shadow-box", title: "Shadow Box", category: "Dance & theatre",
    description: "Two miniature marquees frame a raised box",
    recipe: {"v":2,"room":"club","truss":"straight","stage":"plain","heightM":4,"widthM":10,"rows":["w.w...w.w"],"floor":".........","crowd":0.35,"mood":4,"haze":0.2,"name":"Shadow Box","pieces":[[1,"r",0,50,400,200,40],[2,"m",-400,-100,58,0,0],[3,"m",400,-100,58,0,0]]},
  },
  {
    id: "aerial-circle", title: "Aerial Circle", category: "Dance & theatre",
    description: "Circular overhead focus above a stepped thrust",
    recipe: {"v":2,"room":"arena","truss":"ring","stage":"thrust","heightM":11,"widthM":20,"rows":["w..w..w..w.."],"floor":"p.......p","crowd":0.7,"mood":6,"haze":0.2,"name":"Aerial Circle","pieces":[[1,"b",0,600,600,200,40],[2,"b",0,750,600,100,20],[3,"w",-1150,0,300,300,0],[4,"w",1150,0,300,300,0]]},
  },
  {
    id: "four-doorways", title: "Four Doorways", category: "Dance & theatre",
    description: "Two archways and paired entries at the wings",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"plain","heightM":12,"widthM":22,"rows":["w.w...w.w","..b...b..","w..www..w"],"floor":"..p...p..","crowd":0.85,"mood":3,"haze":0.35,"name":"Four Doorways","pieces":[[1,"w",-1200,-200,200,200,0],[2,"w",1200,-200,200,200,0],[3,"a",-500,-300,90,0,0],[4,"a",500,-300,90,0,0]]},
  },
  {
    id: "bows-on-the-steps", title: "Bows on the Steps", category: "Dance & theatre",
    description: "Three broad audience-facing terraces",
    recipe: {"v":2,"room":"arena","truss":"v","stage":"plain","heightM":11,"widthM":18,"rows":["b..b.b..b","w.w.w.w.w"],"floor":"p.p...p.p","crowd":0.7,"mood":7,"haze":0.35,"name":"Bows on the Steps","pieces":[[1,"b",0,525,800,150,60],[2,"b",0,675,700,150,40],[3,"b",0,825,600,150,20]]},
  },
  // Fashion & runways
  {
    id: "photo-finish", title: "Photo Finish", category: "Fashion & runways",
    description: "T runway with two photographer-facing tips",
    recipe: {"v":2,"room":"arena","truss":"straight","stage":"runway","heightM":9.5,"widthM":16,"rows":["w.w.w.w.w","b.b.b.b.b","w...w...w"],"floor":".........","crowd":0.7,"mood":3,"haze":0.35,"name":"Photo Finish","pieces":[[1,"b",-220,900,200,200,0],[2,"b",220,900,200,200,0]]},
  },
  {
    id: "parallel-lines", title: "Parallel Lines", category: "Fashion & runways",
    description: "Two long lanes joined at the far end",
    recipe: {"v":2,"room":"warehouse","truss":"v","stage":"plain","heightM":9,"widthM":14,"rows":["bb..b..bb","w.w...w.w"],"floor":"p.......p","crowd":0.55,"mood":6,"haze":0.35,"name":"Parallel Lines","pieces":[[1,"c",-300,550,200,400,0],[2,"c",300,550,200,400,0],[3,"b",0,850,800,200,0]]},
  },
  {
    id: "runway-loop", title: "Runway Loop", category: "Fashion & runways",
    description: "Wide rectangular loop with a central opening",
    recipe: {"v":2,"room":"festival","truss":"ring","stage":"plain","heightM":12,"widthM":22,"rows":["wwb.wwb.wwb."],"floor":"..p...p..","crowd":0.85,"mood":7,"haze":0.35,"name":"Runway Loop","pieces":[[1,"c",-600,775,200,450,0],[2,"c",600,775,200,450,0],[3,"b",-350,1075,700,150,0],[4,"b",350,1075,700,150,0]],"sides":true},
  },
  {
    id: "model-exchange", title: "Model Exchange", category: "Fashion & runways",
    description: "Side passing bays halfway down a single lane",
    recipe: {"v":2,"room":"arena","truss":"straight","stage":"runway","heightM":11,"widthM":18,"rows":["w..w.w..w","ww.w.w.ww"],"floor":".........","crowd":0.7,"mood":1,"haze":0.2,"name":"Model Exchange","pieces":[[1,"b",-220,750,200,300,0],[2,"b",220,750,200,300,0]]},
  },
  {
    id: "three-lanes", title: "Three Lanes", category: "Fashion & runways",
    description: "A long center line between shorter outer lanes",
    recipe: {"v":2,"room":"arena","truss":"v","stage":"runway","heightM":11,"widthM":20,"rows":["w.w...w.w","bb.b.b.bb","w.w.w.w.w"],"floor":".p.....p.","crowd":0.7,"mood":3,"haze":0.35,"name":"Three Lanes","pieces":[[1,"c",-600,700,250,400,0],[2,"c",600,700,250,400,0]]},
  },
  {
    id: "left-hook", title: "Left Hook", category: "Fashion & runways",
    description: "A left-hand return from center stage",
    recipe: {"v":2,"room":"warehouse","truss":"straight","stage":"plain","heightM":7.5,"widthM":12,"rows":["w.b...b.w"],"floor":".........","crowd":0.55,"mood":5,"haze":0.35,"name":"Left Hook","pieces":[[1,"c",0,500,200,400,0],[2,"b",-200,800,600,200,0]]},
  },
  {
    id: "high-couture", title: "High Couture", category: "Fashion & runways",
    description: "Two rear platforms and a tiered runway head",
    recipe: {"v":2,"room":"arena","truss":"ring","stage":"plain","heightM":11,"widthM":18,"rows":["bwb.bwb.bwb."],"floor":".........","crowd":0.7,"mood":3,"haze":0.35,"name":"High Couture","pieces":[[1,"b",-600,-100,300,400,60],[2,"b",600,-100,300,400,60],[3,"c",0,650,300,400,0],[4,"b",0,950,600,200,20]]},
  },
  {
    id: "side-sweep", title: "Side Sweep", category: "Fashion & runways",
    description: "A single offset walkway and broad lateral turn",
    recipe: {"v":2,"room":"arena","truss":"straight","stage":"plain","heightM":9.5,"widthM":16,"rows":["w.w.w.w.w","b..b.b..b","ww.w.w.ww"],"floor":"..p...p..","crowd":0.7,"mood":0,"haze":0.35,"name":"Side Sweep","pieces":[[1,"c",500,600,200,400,0],[2,"b",200,900,800,200,0]]},
  },
  {
    id: "square-cross", title: "Square Cross", category: "Fashion & runways",
    description: "A broad cross beneath twin chevrons",
    recipe: {"v":2,"room":"warehouse","truss":"v","stage":"plain","heightM":9,"widthM":14,"rows":["b.......b","w.w...w.w"],"floor":"p.......p","crowd":0.55,"mood":4,"haze":0.35,"name":"Square Cross","pieces":[[1,"c",0,650,200,600,0],[2,"b",-275,650,350,250,0],[3,"b",275,650,350,250,0]]},
  },
  {
    id: "runway-islands", title: "Runway Islands", category: "Fashion & runways",
    description: "Two offset turn platforms beyond a wide thrust",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"thrust","heightM":12,"widthM":24,"rows":["w.w...w.w","..b...b..","..w.w.w.."],"floor":"..p...p..","crowd":0.85,"mood":7,"haze":0.35,"name":"Runway Islands","pieces":[[1,"b",-300,1050,200,300,0],[2,"b",300,1050,200,300,0],[3,"w",-1350,0,300,400,0],[4,"w",1350,0,300,400,0]]},
  },
  {
    id: "camera-alley", title: "Camera Alley", category: "Fashion & runways",
    description: "Long outside walks and an inset central apron",
    recipe: {"v":2,"room":"arena","truss":"v","stage":"plain","heightM":11,"widthM":18,"rows":["w..www..w"],"floor":".........","crowd":0.7,"mood":3,"haze":0,"name":"Camera Alley","pieces":[[1,"c",-700,750,200,600,0],[2,"c",700,750,200,600,0],[3,"b",0,575,500,250,0]]},
  },
  {
    id: "finale-fan", title: "Finale Fan", category: "Fashion & runways",
    description: "A widening six-piece catwalk finale",
    recipe: {"v":2,"room":"festival","truss":"ring","stage":"runway","heightM":12,"widthM":26,"rows":["w.w.w.w.w.w."],"floor":".p.....p.","crowd":0.85,"mood":6,"haze":0.2,"name":"Finale Fan","pieces":[[1,"b",-195,700,150,200,0],[2,"b",195,700,150,200,0],[3,"b",-270,900,300,200,0],[4,"b",270,900,300,200,0],[5,"b",-345,1100,450,200,0],[6,"b",345,1100,450,200,0]],"sides":true},
  },
  // Broadcast & events
  {
    id: "panel-discussion", title: "Panel Discussion", category: "Broadcast & events",
    description: "Low broad panel platform and one host mark",
    recipe: {"v":2,"room":"warehouse","truss":"straight","stage":"plain","heightM":7.5,"widthM":12,"rows":["w...w...w"],"floor":".........","crowd":0.55,"mood":3,"haze":0,"name":"Panel Discussion","pieces":[[1,"b",0,400,700,200,20],[2,"b",400,0,200,200,20]]},
  },
  {
    id: "debate-hall", title: "Debate Hall", category: "Broadcast & events",
    description: "Two symmetric lectern decks face the audience",
    recipe: {"v":2,"room":"warehouse","truss":"straight","stage":"plain","heightM":9,"widthM":14,"rows":[".w.w.w.w.",".b.b.b.b.","w.w...w.w"],"floor":".........","crowd":0.55,"mood":0,"haze":0.35,"name":"Debate Hall","pieces":[[1,"c",-300,450,300,200,0],[2,"c",300,450,300,200,0],[3,"w",-750,0,100,300,0],[4,"w",750,0,100,300,0]]},
  },
  {
    id: "keynote", title: "Keynote", category: "Broadcast & events",
    description: "One speaker extension and a side demo shelf",
    recipe: {"v":2,"room":"arena","truss":"v","stage":"thrust","heightM":11,"widthM":18,"rows":["b..www..b"],"floor":".........","crowd":0.7,"mood":1,"haze":0.35,"name":"Keynote","pieces":[[1,"b",-600,0,400,300,40],[2,"b",0,850,300,200,0]],"sides":true},
  },
  {
    id: "award-stairs", title: "Award Stairs", category: "Broadcast & events",
    description: "Podium steps with two illuminated side marquees",
    recipe: {"v":2,"room":"arena","truss":"straight","stage":"plain","heightM":11,"widthM":20,"rows":["w.w...w.w","bb.b.b.bb","w..w.w..w"],"floor":".p.....p.","crowd":0.7,"mood":3,"haze":0.35,"name":"Award Stairs","pieces":[[1,"b",0,-400,700,100,120],[2,"b",0,-300,700,100,80],[3,"b",0,-200,700,100,40],[4,"b",0,600,200,200,0],[5,"b",0,800,500,200,0],[6,"m",-800,-200,120,0,0],[7,"m",800,-200,120,0,0]],"sides":true},
  },
  {
    id: "gameshow-desks", title: "Gameshow Desks", category: "Broadcast & events",
    description: "Four contestant platforms beside a host riser",
    recipe: {"v":2,"room":"arena","truss":"ring","stage":"plain","heightM":9.5,"widthM":16,"rows":["wbwwbwwbwwbw"],"floor":"p..p.p..p","crowd":0.7,"mood":4,"haze":0.35,"name":"Gameshow Desks","pieces":[[1,"r",0,50,500,250,40],[2,"b",-400,0,200,200,40],[3,"b",400,0,200,200,40],[4,"b",-650,0,200,200,20],[5,"b",650,0,200,200,20]]},
  },
  {
    id: "esports-faceoff", title: "Esports Faceoff", category: "Broadcast & events",
    description: "Two opposing team areas with a center trophy walk",
    recipe: {"v":2,"room":"festival","truss":"v","stage":"plain","heightM":12,"widthM":22,"rows":["b.b...b.b","ww..w..ww","bb.b.b.bb"],"floor":"p.......p","crowd":0.85,"mood":5,"haze":0.35,"name":"Esports Faceoff","pieces":[[1,"b",-700,0,600,400,60],[2,"b",700,0,600,400,60],[3,"c",0,800,300,500,0],[4,"m",-900,-400,80,0,0],[5,"m",900,-400,80,0,0]],"sides":true},
  },
  {
    id: "product-reveal", title: "Product Reveal", category: "Broadcast & events",
    description: "A raised display plinth under a circular rig",
    recipe: {"v":2,"room":"arena","truss":"ring","stage":"thrust","heightM":9.5,"widthM":16,"rows":["w.bb.ww.bb.w"],"floor":"..p...p..","crowd":0.7,"mood":6,"haze":0.35,"name":"Product Reveal","pieces":[[1,"b",0,550,400,200,40],[2,"m",-600,-200,90,0,0],[3,"m",600,-200,90,0,0]]},
  },
  {
    id: "interview-lounge", title: "Interview Lounge", category: "Broadcast & events",
    description: "Conversational grouping around a shallow apron",
    recipe: {"v":2,"room":"club","truss":"straight","stage":"plain","heightM":4,"widthM":10,"rows":["ww.w.w.ww","w...w...w"],"floor":".........","crowd":0.35,"mood":7,"haze":0,"name":"Interview Lounge","pieces":[[1,"b",100,350,500,200,0],[2,"b",-400,0,150,200,20]]},
  },
  {
    id: "press-conference", title: "Press Conference", category: "Broadcast & events",
    description: "Three camera-facing levels with open sides",
    recipe: {"v":2,"room":"warehouse","truss":"straight","stage":"thrust","heightM":9,"widthM":14,"rows":["w.w...w.w"],"floor":".........","crowd":0.55,"mood":3,"haze":0,"name":"Press Conference","pieces":[[1,"b",0,-250,600,100,40],[2,"b",0,-150,600,100,20],[3,"b",0,500,500,200,20]]},
  },
  {
    id: "graduation-walk", title: "Graduation Walk", category: "Broadcast & events",
    description: "A connected crossing for entrances and exits",
    recipe: {"v":2,"room":"arena","truss":"v","stage":"plain","heightM":11,"widthM":18,"rows":["..w.w.w..","..ww.ww.."],"floor":".........","crowd":0.7,"mood":0,"haze":0,"name":"Graduation Walk","pieces":[[1,"w",-1050,0,300,200,0],[2,"w",1050,0,300,200,0],[3,"b",0,550,800,200,0],[4,"b",-550,550,300,200,0],[5,"b",550,550,300,200,0]]},
  },
  {
    id: "live-podcast", title: "Live Podcast", category: "Broadcast & events",
    description: "Small ring truss above two seated guest zones",
    recipe: {"v":2,"room":"club","truss":"ring","stage":"plain","heightM":4,"widthM":8,"rows":["w.w.w.w.w.w."],"floor":".........","crowd":0.35,"mood":2,"haze":0,"name":"Live Podcast","pieces":[[1,"b",-275,0,150,150,20],[2,"b",275,0,150,150,20],[3,"b",0,315,400,150,0]]},
  },
  {
    id: "prize-night", title: "Prize Night", category: "Broadcast & events",
    description: "Central carpet with stars and two winner platforms",
    recipe: {"v":2,"room":"festival","truss":"v","stage":"runway","heightM":12,"widthM":24,"rows":["w.w.w.w.w","b.b.b.b.b","w.w.w.w.w"],"floor":"p..p.p..p","crowd":0.85,"mood":7,"haze":0.35,"name":"Prize Night","pieces":[[1,"b",-600,0,400,400,60],[2,"b",600,0,400,400,60],[3,"b",-270,1100,300,200,0],[4,"b",270,1100,300,200,0],[5,"s",-900,-300,110,0,0],[6,"s",900,-300,110,0,0]],"sides":true},
  },
  // Orchestra & choir
  {
    id: "chamber-steps", title: "Chamber Steps", category: "Orchestra & choir",
    description: "Two straight terraces with a conductor apron",
    recipe: {"v":2,"room":"warehouse","truss":"straight","stage":"plain","heightM":9,"widthM":14,"rows":["w...w...w"],"floor":".........","crowd":0.55,"mood":3,"haze":0,"name":"Chamber Steps","pieces":[[1,"b",0,-250,800,100,40],[2,"b",0,-150,800,100,20],[3,"b",0,425,200,150,0]]},
  },
  {
    id: "choir-crescent", title: "Choir Crescent", category: "Orchestra & choir",
    description: "A high middle bank steps down around two sides",
    recipe: {"v":2,"room":"arena","truss":"v","stage":"plain","heightM":11,"widthM":20,"rows":["ww.w.w.ww","b..bbb..b","w.w...w.w"],"floor":".........","crowd":0.7,"mood":6,"haze":0.35,"name":"Choir Crescent","pieces":[[1,"b",0,-300,800,200,80],[2,"b",-600,-200,400,200,60],[3,"b",600,-200,400,200,60],[4,"b",-800,0,300,200,40],[5,"b",800,0,300,200,40]]},
  },
  {
    id: "string-quartet", title: "String Quartet", category: "Orchestra & choir",
    description: "Four instrumental stations encircle a clear center",
    recipe: {"v":2,"room":"warehouse","truss":"ring","stage":"plain","heightM":7.5,"widthM":12,"rows":["b.wb.wb.wb.w"],"floor":".........","crowd":0.55,"mood":3,"haze":0.35,"name":"String Quartet","pieces":[[1,"b",-350,-140,200,150,20],[2,"b",350,-140,200,150,20],[3,"b",-350,140,200,150,20],[4,"b",350,140,200,150,20],[5,"b",0,350,200,100,0]]},
  },
  {
    id: "percussion-hall", title: "Percussion Hall", category: "Orchestra & choir",
    description: "Five graduated platforms for percussion sections",
    recipe: {"v":2,"room":"arena","truss":"straight","stage":"plain","heightM":9.5,"widthM":16,"rows":["..b.b.b..","w..w.w..w",".b.b.b.b."],"floor":"p..p.p..p","crowd":0.7,"mood":2,"haze":0.35,"name":"Percussion Hall","pieces":[[1,"b",0,-250,400,150,80],[2,"b",-400,-250,300,150,60],[3,"b",400,-250,300,150,60],[4,"b",-600,0,200,300,40],[5,"b",600,0,200,300,40]]},
  },
  {
    id: "concert-shell", title: "Concert Shell", category: "Orchestra & choir",
    description: "Three banks in a deep rectangular shell",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"plain","heightM":12,"widthM":24,"rows":["w..www..w","b.b...b.b","w.w.w.w.w"],"floor":".........","crowd":0.85,"mood":0,"haze":0.35,"name":"Concert Shell","pieces":[[1,"b",0,-500,800,100,60],[2,"b",0,-400,800,100,40],[3,"b",0,-300,800,100,20],[4,"b",-700,-200,600,500,40],[5,"b",700,-200,600,500,40]]},
  },
  {
    id: "big-band", title: "Big Band", category: "Orchestra & choir",
    description: "Split brass tiers, rhythm section and solo walkway",
    recipe: {"v":2,"room":"arena","truss":"v","stage":"plain","heightM":11,"widthM":18,"rows":["w.w.w.w.w","b..b.b..b","ww..w..ww"],"floor":"..p...p..","crowd":0.7,"mood":3,"haze":0.35,"name":"Big Band","pieces":[[1,"b",-400,-300,700,150,60],[2,"b",400,-300,700,150,60],[3,"b",-400,-150,700,150,20],[4,"b",400,-150,700,150,20],[5,"b",0,575,300,250,0]]},
  },
  {
    id: "opera-apron", title: "Opera Apron", category: "Orchestra & choir",
    description: "A rear arch behind a wide, flanked apron",
    recipe: {"v":2,"room":"arena","truss":"straight","stage":"thrust","heightM":11,"widthM":20,"rows":[".w.w.w.w."],"floor":".........","crowd":0.7,"mood":7,"haze":0,"name":"Opera Apron","pieces":[[1,"c",-600,600,400,200,0],[2,"c",600,600,400,200,0],[3,"a",0,-250,140,0,0]]},
  },
  {
    id: "choral-loft", title: "Choral Loft", category: "Orchestra & choir",
    description: "Nine risers across three choral sections",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"plain","heightM":12,"widthM":26,"rows":["w.w...w.w","..b...b..","ww.w.w.ww"],"floor":".........","crowd":0.85,"mood":3,"haze":0.35,"name":"Choral Loft","pieces":[[1,"b",-750,-450,700,150,120],[2,"b",-750,-300,700,150,80],[3,"b",-750,-150,700,150,40],[4,"b",0,-450,700,150,120],[5,"b",0,-300,700,150,80],[6,"b",0,-150,700,150,40],[7,"b",750,-450,700,150,120],[8,"b",750,-300,700,150,80],[9,"b",750,-150,700,150,40]],"sides":true},
  },
  {
    id: "candlelight-ensemble", title: "Candlelight Ensemble", category: "Orchestra & choir",
    description: "Four small lantern towers beside the ensemble",
    recipe: {"v":2,"room":"warehouse","truss":"ring","stage":"thrust","heightM":9,"widthM":14,"rows":["ww.bww.bww.b"],"floor":"p.p...p.p","crowd":0.55,"mood":3,"haze":0.35,"name":"Candlelight Ensemble","pieces":[[1,"m",-500,-200,60,0,0],[2,"m",500,-200,60,0,0],[3,"m",-500,200,45,0,0],[4,"m",500,200,45,0,0]]},
  },
  {
    id: "recital-lane", title: "Recital Lane", category: "Orchestra & choir",
    description: "Low piano riser beside an offset solo lane",
    recipe: {"v":2,"room":"warehouse","truss":"v","stage":"plain","heightM":7.5,"widthM":12,"rows":["..w.w.w..","w..w.w..w"],"floor":".........","crowd":0.55,"mood":1,"haze":0,"name":"Recital Lane","pieces":[[1,"b",350,-50,300,300,20],[2,"c",-250,450,250,300,0]]},
  },
  {
    id: "symphonic-rock", title: "Symphonic Rock", category: "Orchestra & choir",
    description: "An overhead ring between two high terraces",
    recipe: {"v":2,"room":"festival","truss":"ring","stage":"thrust","heightM":12,"widthM":22,"rows":["bwwbwwbwwbww"],"floor":"p..p.p..p","crowd":0.85,"mood":5,"haze":0.35,"name":"Symphonic Rock","pieces":[[1,"b",-700,-200,500,400,80],[2,"b",700,-200,500,400,80],[3,"b",-700,100,500,200,40],[4,"b",700,100,500,200,40],[5,"b",0,-350,600,200,60]]},
  },
  {
    id: "jazz-fan", title: "Jazz Fan", category: "Orchestra & choir",
    description: "Low inside ledges fan outward into raised wings",
    recipe: {"v":2,"room":"arena","truss":"v","stage":"plain","heightM":11,"widthM":18,"rows":["bb..b..bb","w.w.w.w.w","b..b.b..b"],"floor":"p.......p","crowd":0.7,"mood":0,"haze":0.35,"name":"Jazz Fan","pieces":[[1,"b",-350,-100,250,200,20],[2,"b",350,-100,250,200,20],[3,"b",-650,0,350,300,40],[4,"b",650,0,350,300,40],[5,"w",-1000,0,200,300,60],[6,"w",1000,0,200,300,60]]},
  },
  // Clubs & electronic
  {
    id: "booth-in-the-pit", title: "Booth in the Pit", category: "Clubs & electronic",
    description: "A low center surrounded by U-shaped raised sides",
    recipe: {"v":2,"room":"warehouse","truss":"ring","stage":"plain","heightM":7.5,"widthM":12,"rows":["wbwbwbwbwbwb"],"floor":"p.p...p.p","crowd":0.55,"mood":1,"haze":0.3,"name":"Booth in the Pit","pieces":[[1,"b",-300,0,200,400,60],[2,"b",300,0,200,400,60],[3,"b",0,-175,400,150,60]]},
  },
  {
    id: "industrial-loft", title: "Industrial Loft", category: "Clubs & electronic",
    description: "An offset bank of towers and a high booth",
    recipe: {"v":2,"room":"warehouse","truss":"v","stage":"plain","heightM":9,"widthM":14,"rows":["bb.b.b.bb","w.w...w.w","b.b.b.b.b"],"floor":".p.....p.","crowd":0.55,"mood":2,"haze":0.3,"name":"Industrial Loft","pieces":[[1,"r",0,50,500,300,80],[2,"m",-500,-200,100,0,0],[3,"m",-500,20,80,0,0],[4,"m",-500,200,60,0,0]]},
  },
  {
    id: "mirror-booths", title: "Mirror Booths", category: "Clubs & electronic",
    description: "Twin control platforms and a central divider",
    recipe: {"v":2,"room":"warehouse","truss":"straight","stage":"plain","heightM":9,"widthM":16,"rows":["..b.b.b..","..ww.ww..","bb..b..bb"],"floor":"p..p.p..p","crowd":0.55,"mood":4,"haze":0.4,"name":"Mirror Booths","pieces":[[1,"b",-500,0,400,300,80],[2,"b",500,0,400,300,80],[3,"b",0,-250,200,150,100]]},
  },
  {
    id: "disco-balcony", title: "Disco Balcony", category: "Clubs & electronic",
    description: "A short thrust and high side boxes",
    recipe: {"v":2,"room":"club","truss":"ring","stage":"thrust","heightM":4,"widthM":10,"rows":["bwb.bwb.bwb."],"floor":"p.......p","crowd":0.35,"mood":7,"haze":0.35,"name":"Disco Balcony","pieces":[[1,"w",-600,0,200,200,80],[2,"w",600,0,200,200,80],[3,"r",0,50,400,200,40]]},
  },
  {
    id: "basement-sessions", title: "Basement Sessions", category: "Clubs & electronic",
    description: "Low V bar over a shallow booth riser",
    recipe: {"v":2,"room":"club","truss":"v","stage":"plain","heightM":4,"widthM":8,"rows":["b.w.w.w.b"],"floor":".........","crowd":0.35,"mood":5,"haze":0.3,"name":"Basement Sessions","pieces":[[1,"r",0,50,400,200,20]]},
  },
  {
    id: "trance-arch", title: "Trance Arch", category: "Clubs & electronic",
    description: "Runway below a pair of nested rear portals",
    recipe: {"v":2,"room":"arena","truss":"straight","stage":"runway","heightM":11,"widthM":18,"rows":["b.......b","ww..w..ww","bb.b.b.bb"],"floor":"p.......p","crowd":0.7,"mood":6,"haze":0.35,"name":"Trance Arch","pieces":[[1,"a",0,-300,120,0,0],[2,"a",0,-160,80,0,0]]},
  },
  {
    id: "twin-orbit", title: "Twin Orbit", category: "Clubs & electronic",
    description: "Ring hang with outer twin star sculptures",
    recipe: {"v":2,"room":"warehouse","truss":"ring","stage":"thrust","heightM":9,"widthM":16,"rows":["b.w.b.w.b.w."],"floor":"..p...p..","crowd":0.55,"mood":4,"haze":0.35,"name":"Twin Orbit","pieces":[[1,"c",-600,550,200,300,0],[2,"c",600,550,200,300,0],[3,"s",-600,-100,85,0,0],[4,"s",600,-100,85,0,0]]},
  },
  {
    id: "breakbeat-steps", title: "Breakbeat Steps", category: "Clubs & electronic",
    description: "Staggered steps lead away from a high booth",
    recipe: {"v":2,"room":"warehouse","truss":"straight","stage":"plain","heightM":9,"widthM":14,"rows":["b..b.b..b","ww.w.w.ww","b.b...b.b"],"floor":"p.p...p.p","crowd":0.55,"mood":0,"haze":0.3,"name":"Breakbeat Steps","pieces":[[1,"r",0,50,500,300,80],[2,"b",-350,50,200,300,60],[3,"b",350,50,200,300,60],[4,"b",-550,50,200,300,20],[5,"b",550,50,200,300,20]]},
  },
  {
    id: "side-room", title: "Side Room", category: "Clubs & electronic",
    description: "Asymmetric wing and a low wraparound extension",
    recipe: {"v":2,"room":"club","truss":"straight","stage":"plain","heightM":4,"widthM":10,"rows":["b.b...b.b","w.w...w.w"],"floor":".p.....p.","crowd":0.35,"mood":1,"haze":0.35,"name":"Side Room","pieces":[[1,"w",-600,0,200,400,0],[2,"b",-300,325,400,150,0]]},
  },
  {
    id: "dub-chamber", title: "Dub Chamber", category: "Clubs & electronic",
    description: "Double stacks behind opposite thrust corners",
    recipe: {"v":2,"room":"warehouse","truss":"v","stage":"thrust","heightM":7.5,"widthM":12,"rows":["b.b.b.b.b","..w.w.w.."],"floor":"p..p.p..p","crowd":0.55,"mood":2,"haze":0.35,"name":"Dub Chamber","pieces":[[1,"m",-470,-170,100,0,0],[2,"m",470,-170,100,0,0],[3,"m",-325,100,60,0,0],[4,"m",325,100,60,0,0]]},
  },
  {
    id: "grid-tunnel", title: "Grid Tunnel", category: "Clubs & electronic",
    description: "Parallel light rows between six stage towers",
    recipe: {"v":2,"room":"warehouse","truss":"straight","stage":"plain","heightM":9,"widthM":16,"rows":["ww..w..ww","bb..b..bb","w..www..w"],"floor":"p.......p","crowd":0.55,"mood":6,"haze":0.4,"name":"Grid Tunnel","pieces":[[1,"m",-650,-250,90,0,0],[2,"m",650,-250,90,0,0],[3,"m",-650,0,90,0,0],[4,"m",650,0,90,0,0],[5,"m",-650,250,90,0,0],[6,"m",650,250,90,0,0]]},
  },
  {
    id: "boiler-deck", title: "Boiler Deck", category: "Clubs & electronic",
    description: "A compact ring and connected cross-shaped booth",
    recipe: {"v":2,"room":"warehouse","truss":"ring","stage":"plain","heightM":9,"widthM":14,"rows":["wwb.wwb.wwb."],"floor":"..p...p..","crowd":0.55,"mood":5,"haze":0.3,"name":"Boiler Deck","pieces":[[1,"r",0,50,400,300,60],[2,"b",-350,50,300,150,60],[3,"b",350,50,300,150,60],[4,"b",0,275,200,150,60]]},
  },
  // Festival stages
  {
    id: "sunset-bowl", title: "Sunset Bowl", category: "Festival stages",
    description: "A broad apron with open terraced wings",
    recipe: {"v":2,"room":"festival","truss":"v","stage":"thrust","heightM":11,"widthM":20,"rows":["w.w...w.w","bb.b.b.bb","w...w...w"],"floor":".p.....p.","crowd":0.85,"mood":2,"haze":0.35,"name":"Sunset Bowl","pieces":[[1,"b",-700,100,400,400,40],[2,"b",700,100,400,400,40],[3,"w",-1150,100,300,400,80],[4,"w",1150,100,300,400,80]],"sides":true},
  },
  {
    id: "skyline", title: "Skyline", category: "Festival stages",
    description: "Six staggered skyline towers across the rear",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"plain","heightM":12,"widthM":24,"rows":["..b.b.b..","w.w...w.w","b.b.b.b.b"],"floor":"p..p.p..p","crowd":0.85,"mood":0,"haze":0.3,"name":"Skyline","pieces":[[1,"r",0,50,600,300,80],[2,"m",-400,-400,160,0,0],[3,"m",400,-400,160,0,0],[4,"m",-700,-400,125,0,0],[5,"m",700,-400,125,0,0],[6,"m",-1000,-400,90,0,0],[7,"m",1000,-400,90,0,0]],"sides":true},
  },
  {
    id: "twin-piers", title: "Twin Piers", category: "Festival stages",
    description: "Two long walkways with wide turn platforms",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"plain","heightM":12,"widthM":22,"rows":["w..www..w","b.b...b.b","..ww.ww.."],"floor":"p.......p","crowd":0.85,"mood":1,"haze":0.35,"name":"Twin Piers","pieces":[[1,"c",-600,750,200,400,0],[2,"c",600,750,200,400,0],[3,"b",-600,1050,500,200,0],[4,"b",600,1050,500,200,0],[5,"b",0,-300,800,300,80]]},
  },
  {
    id: "panorama", title: "Panorama", category: "Festival stages",
    description: "Full-width two-level band shell with end wings",
    recipe: {"v":2,"room":"festival","truss":"v","stage":"plain","heightM":12,"widthM":26,"rows":["w.w.w.w.w","b..b.b..b","w..w.w..w"],"floor":"..p...p..","crowd":0.85,"mood":6,"haze":0.35,"name":"Panorama","pieces":[[1,"b",-850,-350,800,300,80],[2,"b",850,-350,800,300,80],[3,"b",-850,-50,800,300,40],[4,"b",850,-50,800,300,40],[5,"w",-1450,-100,300,600,0],[6,"w",1450,-100,300,600,0]],"sides":true},
  },
  {
    id: "roadhouse", title: "Roadhouse", category: "Festival stages",
    description: "A low acoustic porch with a side entry on each end",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"thrust","heightM":11,"widthM":16,"rows":["w.w.w.w.w"],"floor":".........","crowd":0.85,"mood":3,"haze":0.05,"name":"Roadhouse","pieces":[[1,"w",-900,0,200,400,0],[2,"w",900,0,200,400,0],[3,"c",-550,475,300,150,0],[4,"c",550,475,300,150,0]]},
  },
  {
    id: "satellite-stage", title: "Satellite Stage", category: "Festival stages",
    description: "A long central walk to a B-stage",
    recipe: {"v":2,"room":"festival","truss":"ring","stage":"plain","heightM":12,"widthM":24,"rows":["b.w.b.w.b.w."],"floor":"..p...p..","crowd":0.85,"mood":4,"haze":0.35,"name":"Satellite Stage","pieces":[[1,"c",0,750,200,300,0],[2,"b",0,1050,700,300,0],[3,"w",-1300,0,200,400,0],[4,"w",1300,0,200,400,0]],"sides":true},
  },
  {
    id: "six-points", title: "Six Points", category: "Festival stages",
    description: "Six forward fingers divide the front line",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"runway","heightM":12,"widthM":26,"rows":["b..b.b..b",".w.w.w.w.","..b.b.b.."],"floor":"p.p...p.p","crowd":0.85,"mood":5,"haze":0.35,"name":"Six Points","pieces":[[1,"c",-400,850,200,500,0],[2,"c",400,850,200,500,0],[3,"c",-800,800,200,400,0],[4,"c",800,800,200,400,0],[5,"c",-1200,750,200,300,0],[6,"c",1200,750,200,300,0]],"sides":true},
  },
  {
    id: "valley-stage", title: "Valley Stage", category: "Festival stages",
    description: "Twin stair banks descend to a clear central valley",
    recipe: {"v":2,"room":"festival","truss":"v","stage":"plain","heightM":11,"widthM":18,"rows":["b.b...b.b","ww.w.w.ww","b.b...b.b"],"floor":".p.....p.","crowd":0.85,"mood":1,"haze":0.35,"name":"Valley Stage","pieces":[[1,"b",-350,-100,200,400,40],[2,"b",350,-100,200,400,40],[3,"b",-550,-100,200,400,80],[4,"b",550,-100,200,400,80],[5,"b",-750,-100,200,400,120],[6,"b",750,-100,200,400,120],[7,"b",0,600,500,300,0]]},
  },
  {
    id: "island-chain", title: "Island Chain", category: "Festival stages",
    description: "A line of three elevated runway platforms",
    recipe: {"v":2,"room":"festival","truss":"ring","stage":"runway","heightM":12,"widthM":22,"rows":["bwwbwwbwwbww"],"floor":"p..p.p..p","crowd":0.85,"mood":7,"haze":0.3,"name":"Island Chain","pieces":[[1,"b",0,650,200,200,20],[2,"b",0,850,200,200,40],[3,"b",0,1050,200,200,20],[4,"s",-800,-200,120,0,0],[5,"s",800,-200,120,0,0]],"sides":true},
  },
  {
    id: "open-air-plaza", title: "Open Air Plaza", category: "Festival stages",
    description: "A stepped central plaza with flanking extensions",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"plain","heightM":11,"widthM":20,"rows":["ww..w..ww","bb..b..bb","..w.w.w.."],"floor":".........","crowd":0.85,"mood":3,"haze":0.35,"name":"Open Air Plaza","pieces":[[1,"b",0,700,800,400,0],[2,"b",-600,600,400,200,0],[3,"b",600,600,400,200,0],[4,"w",-1125,0,250,400,0],[5,"w",1125,0,250,400,0]],"sides":true},
  },
  {
    id: "crosswind", title: "Crosswind", category: "Festival stages",
    description: "Offset rear and forward blocks cut across a thrust",
    recipe: {"v":2,"room":"festival","truss":"v","stage":"thrust","heightM":12,"widthM":24,"rows":[".b.b.b.b.","w..www..w","..b...b.."],"floor":"..p...p..","crowd":0.85,"mood":0,"haze":0.3,"name":"Crosswind","pieces":[[1,"b",-700,-300,700,400,80],[2,"b",700,200,700,400,60],[3,"b",-700,800,300,400,0],[4,"b",0,1050,500,300,0]],"sides":true},
  },
  {
    id: "northern-lights", title: "Northern Lights", category: "Festival stages",
    description: "A tall portal, four columns and a fan-shaped apron",
    recipe: {"v":2,"room":"festival","truss":"ring","stage":"plain","heightM":12,"widthM":26,"rows":["wbwbwbwbwbwb"],"floor":"p.p...p.p","crowd":0.85,"mood":6,"haze":0.35,"name":"Northern Lights","pieces":[[1,"b",0,700,800,200,0],[2,"b",0,900,600,200,0],[3,"b",0,1100,400,200,0],[4,"a",0,-350,150,0,0],[5,"m",-900,-300,140,0,0],[6,"m",900,-300,140,0,0],[7,"m",-1100,0,100,0,0],[8,"m",1100,0,100,0,0]],"sides":true},
  },
  // Scenic worlds
  {
    id: "kelp-forest", title: "Kelp Forest", category: "Scenic worlds",
    description: "A loose forest of tentacle sculptures around the ring",
    recipe: {"v":2,"room":"arena","truss":"ring","stage":"plain","heightM":11,"widthM":18,"rows":["wbwwbwwbwwbw"],"floor":"p..p.p..p","crowd":0.7,"mood":1,"haze":0.35,"name":"Kelp Forest","pieces":[[1,"t",-700,-250,110,45,0],[2,"t",700,-250,110,315,0],[3,"t",-500,100,80,90,0],[4,"t",500,100,80,270,0],[5,"t",-800,250,60,0,0],[6,"t",800,250,60,0,0]]},
  },
  {
    id: "star-parade", title: "Star Parade", category: "Scenic worlds",
    description: "Four stars line a parade stage",
    recipe: {"v":2,"room":"arena","truss":"v","stage":"runway","heightM":11,"widthM":20,"rows":["w..www..w","b.b...b.b","w.w...w.w"],"floor":"p.......p","crowd":0.7,"mood":7,"haze":0.35,"name":"Star Parade","pieces":[[1,"b",-270,1000,300,200,0],[2,"b",270,1000,300,200,0],[3,"s",-700,-200,110,0,0],[4,"s",700,-200,110,0,0],[5,"s",-600,200,70,0,0],[6,"s",600,200,70,0,0]]},
  },
  {
    id: "temple-steps", title: "Temple Steps", category: "Scenic worlds",
    description: "An arch rises above a stepped central approach",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"plain","heightM":12,"widthM":22,"rows":["w.w.w.w.w","b..b.b..b","..ww.ww.."],"floor":"..p...p..","crowd":0.85,"mood":3,"haze":0.35,"name":"Temple Steps","pieces":[[1,"b",0,650,800,200,60],[2,"b",0,850,600,200,40],[3,"b",0,1050,400,200,20],[4,"a",0,-300,160,0,0]]},
  },
  {
    id: "clock-tower", title: "Clock Tower", category: "Scenic worlds",
    description: "Single rear tower high above twin low decks",
    recipe: {"v":2,"room":"warehouse","truss":"ring","stage":"plain","heightM":9,"widthM":14,"rows":["w..w..w..w.."],"floor":"p.......p","crowd":0.55,"mood":2,"haze":0.2,"name":"Clock Tower","pieces":[[1,"b",-400,0,300,300,40],[2,"b",400,0,300,300,40],[3,"m",0,-200,140,0,0]]},
  },
  {
    id: "starboard", title: "Starboard", category: "Scenic worlds",
    description: "A tentacle on one wing and a star on the other",
    recipe: {"v":2,"room":"warehouse","truss":"v","stage":"thrust","heightM":7.5,"widthM":12,"rows":["..b...b..","w.w.w.w.w"],"floor":"..p...p..","crowd":0.55,"mood":6,"haze":0.35,"name":"Starboard","pieces":[[1,"b",0,700,400,200,0],[2,"t",-450,-80,90,45,0],[3,"s",430,-100,80,0,0]]},
  },
  {
    id: "tidal-gate", title: "Tidal Gate", category: "Scenic worlds",
    description: "An ocean portal with a raised booth and two piers",
    recipe: {"v":2,"room":"arena","truss":"straight","stage":"plain","heightM":11,"widthM":18,"rows":["b..b.b..b","ww..w..ww","bb.b.b.bb"],"floor":"p.p...p.p","crowd":0.7,"mood":6,"haze":0.35,"name":"Tidal Gate","pieces":[[1,"r",0,50,600,300,60],[2,"c",-500,650,200,400,0],[3,"c",500,650,200,400,0],[4,"a",0,-250,100,0,0],[5,"t",-700,0,125,0,0],[6,"t",700,0,125,0,0]]},
  },
  {
    id: "constellation", title: "Constellation", category: "Scenic worlds",
    description: "Star field on a three-level rear shelf",
    recipe: {"v":2,"room":"festival","truss":"ring","stage":"thrust","heightM":12,"widthM":24,"rows":["w.w.w.w.w.w."],"floor":".p.....p.","crowd":0.85,"mood":4,"haze":0.2,"name":"Constellation","pieces":[[1,"b",-800,-300,600,300,60],[2,"b",800,-300,600,300,60],[3,"b",0,-300,800,300,80],[4,"s",-800,-300,110,0,0],[5,"s",800,-300,110,0,0],[6,"s",0,-300,140,0,0]],"sides":true},
  },
  {
    id: "desert-arcade", title: "Desert Arcade", category: "Scenic worlds",
    description: "Three portal bays behind a connecting promenade",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"plain","heightM":12,"widthM":26,"rows":["b.b.b.b.b","ww.w.w.ww","b.b...b.b"],"floor":"p..p.p..p","crowd":0.85,"mood":2,"haze":0.35,"name":"Desert Arcade","pieces":[[1,"b",0,700,800,200,0],[2,"b",-700,700,600,200,0],[3,"b",700,700,600,200,0],[4,"a",-800,-300,90,0,0],[5,"a",0,-300,90,0,0],[6,"a",800,-300,90,0,0]]},
  },
  {
    id: "the-lantern-walk", title: "The Lantern Walk", category: "Scenic worlds",
    description: "A runway screened by four marquee lanterns",
    recipe: {"v":2,"room":"arena","truss":"v","stage":"runway","heightM":9.5,"widthM":16,"rows":["bb..b..bb","w.w...w.w"],"floor":"p.......p","crowd":0.7,"mood":3,"haze":0.35,"name":"The Lantern Walk","pieces":[[1,"b",-220,700,200,150,20],[2,"b",220,700,200,150,20],[3,"m",-550,-200,100,0,0],[4,"m",550,-200,100,0,0],[5,"m",-400,200,70,0,0],[6,"m",400,200,70,0,0]]},
  },
  {
    id: "sea-monster", title: "Sea Monster", category: "Scenic worlds",
    description: "Two giant tentacles above short outer wings",
    recipe: {"v":2,"room":"warehouse","truss":"ring","stage":"plain","heightM":9,"widthM":16,"rows":["wwb.wwb.wwb."],"floor":"..p...p..","crowd":0.55,"mood":5,"haze":0.3,"name":"Sea Monster","pieces":[[1,"w",-950,0,300,400,40],[2,"w",950,0,300,400,40],[3,"b",0,500,600,200,0],[4,"t",-950,0,120,0,0],[5,"t",950,0,120,0,0]]},
  },
  {
    id: "rose-garden", title: "Rose Garden", category: "Scenic worlds",
    description: "Marquees and stars mark an archway garden",
    recipe: {"v":2,"room":"festival","truss":"v","stage":"thrust","heightM":12,"widthM":22,"rows":["b..bbb..b","w..www..w"],"floor":"p.p...p.p","crowd":0.85,"mood":7,"haze":0.35,"name":"Rose Garden","pieces":[[1,"c",-800,675,250,250,0],[2,"c",800,675,250,250,0],[3,"a",0,-300,120,0,0],[4,"m",-800,-250,110,0,0],[5,"m",800,-250,110,0,0],[6,"s",-700,200,90,0,0],[7,"s",700,200,90,0,0]]},
  },
  {
    id: "celestial-harbor", title: "Celestial Harbor", category: "Scenic worlds",
    description: "A central arch, stars, sea creatures and a T-shaped pier",
    recipe: {"v":2,"room":"festival","truss":"straight","stage":"runway","heightM":12,"widthM":26,"rows":["bb.b.b.bb","w.w.w.w.w","b..b.b..b"],"floor":".p.....p.","crowd":0.85,"mood":4,"haze":0.35,"name":"Celestial Harbor","pieces":[[1,"b",-270,1100,300,200,0],[2,"b",270,1100,300,200,0],[3,"r",0,50,600,300,60],[4,"a",0,-350,145,0,0],[5,"s",-900,-300,110,0,0],[6,"s",900,-300,110,0,0],[7,"t",-1000,200,120,0,0],[8,"t",1000,200,120,0,0]],"sides":true},
  },
];

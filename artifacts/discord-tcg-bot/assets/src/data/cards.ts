export type StarterCard = {
  id: string;
  name: string;
  artist: string;
  album: string;
  song: string;
  stars: 1 | 2 | 3 | 4 | 5;
  imageFile: string;
};

export const starterCards: StarterCard[] = [
  {
    id: "laufey-bewitched-from-the-start",
    name: "Laufey — From The Start",
    artist: "Laufey",
    album: "Bewitched",
    song: "From The Start",
    stars: 1,
    imageFile: "laufey-from-the-start.jpg",
  },
  {
    id: "laufey-bewitched-promise",
    name: "Laufey — Promise",
    artist: "Laufey",
    album: "Bewitched",
    song: "Promise",
    stars: 3,
    imageFile: "laufey-promise.jpg",
  },
  {
    id: "laufey-bewitched-bewitched",
    name: "Laufey — Bewitched",
    artist: "Laufey",
    album: "Bewitched",
    song: "Bewitched",
    stars: 5,
    imageFile: "laufey-bewitched.jpg",
  },
  {
    id: "clairo-immunity-alewife",
    name: "Clairo — Alewife",
    artist: "Clairo",
    album: "Immunity",
    song: "Alewife",
    stars: 1,
    imageFile: "clairo-alewife.jpg",
  },
  {
    id: "clairo-immunity-bags",
    name: "Clairo — Bags",
    artist: "Clairo",
    album: "Immunity",
    song: "Bags",
    stars: 2,
    imageFile: "clairo-bags.jpg",
  },
  {
    id: "clairo-immunity-sofia",
    name: "Clairo — Sofia",
    artist: "Clairo",
    album: "Immunity",
    song: "Sofia",
    stars: 4,
    imageFile: "clairo-sofia.jpg",
  },
];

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
    id: "laufey-bewitched-dreamer",
    name: "Laufey — Dreamer",
    artist: "Laufey",
    album: "Bewitched",
    song: "Dreamer",
    stars: 1,
    imageFile: "laufey-bewitched-dreamer.png",
  },
];

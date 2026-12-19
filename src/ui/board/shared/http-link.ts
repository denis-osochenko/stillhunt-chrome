/** board HLD §7, §8.3: which link texts the panel treats as links. */

export const isHttp = (link: string): boolean => /^https?:\/\/\S+$/i.test(link);

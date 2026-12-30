// Vite SVG data URLs may contain quotes; CSS url() must keep them quoted.
export const cssUrl = (url: string) => `url(${JSON.stringify(url)})`;

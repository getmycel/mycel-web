/**
 * A DOI's citation as BibTeX, from doi.org's content negotiation (it
 * redirects to the registrar, e.g. Crossref; both allow browser requests).
 */
export async function fetchDoiBibtex(doi: string, signal?: AbortSignal): Promise<string> {
  const url = `https://doi.org/${doi.split("/").map(encodeURIComponent).join("/")}`;
  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: "application/x-bibtex" }, signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error("Couldn't reach doi.org. Check the connection, or paste the BibTeX instead.");
  }
  if (response.status === 404) throw new Error(`No record found for DOI ${doi}.`);
  if (!response.ok) throw new Error(`doi.org answered ${response.status} for DOI ${doi}.`);
  const text = await response.text();
  if (!text.trim().startsWith("@")) throw new Error(`doi.org has no BibTeX for DOI ${doi}.`);
  return text;
}

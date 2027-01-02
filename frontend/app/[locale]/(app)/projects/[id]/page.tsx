import { jsonForScript } from "@/lib/jsonLd";
import { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ProjectDetailPanel } from "@/features/projects/components/ProjectDetailPanel";
import { resolveApiBaseUrl } from "@/lib/apiBaseUrl";
import type { Project } from "@/features/projects/api/project.api";

interface Props {
  params: Promise<{ id: string; locale: string }>;
}

/** null: there is no such project (or it is not public). A server that is busy or down is an error, not a missing page. */
async function getProject(id: string): Promise<Project | null> {
  const res = await fetch(`${resolveApiBaseUrl()}/projects/${id}`, { cache: "no-store", headers: await visitorHeaders() });
  if (res.status >= 500 || res.status === 429) throw new Error(`The project could not be read now (${res.status})`);
  if (!res.ok) return null;
  const json = await res.json();
  return json.data;
}

/** the visitor's own address, so that the API's limit counts each visitor and not the whole site as one */
async function visitorHeaders(): Promise<Record<string, string>> {
  const from = (await headers()).get("x-forwarded-for");
  return from ? { "x-forwarded-for": from } : {};
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const params = await props.params;
  const project = await getProject(params.id).catch(() => null);

  if (!project) {
    return { title: "Project Not Found" };
  }

  const { locale } = params;

  return {
    title: `${project.title} | CLINKA Projects`,
    description: project.description.slice(0, 155) + (project.description.length > 155 ? "..." : ""),
    alternates: {
      canonical: `https://clinkaeng.com/${locale}/projects/${project.id}`,
      languages: {
        en: `https://clinkaeng.com/en/projects/${project.id}`,
        ar: `https://clinkaeng.com/ar/projects/${project.id}`,
        "x-default": `https://clinkaeng.com/en/projects/${project.id}`,
      },
    },
    openGraph: {
      title: project.title,
      description: project.description.slice(0, 155),
      url: `https://clinkaeng.com/${locale}/projects/${project.id}`,
      type: "website",
    },
  };
}

export default async function ProjectPage(props: Props) {
  const params = await props.params;
  const project = await getProject(params.id);

  if (!project) {
    notFound();
  }

  const { locale } = params;
  
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: project.title,
    description: project.description,
    url: `https://clinkaeng.com/${locale}/projects/${project.id}`,
  };

  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [
      {
        "@type": "ListItem",
        "position": 1,
        "name": "Projects",
        "item": `https://clinkaeng.com/${locale}/projects`
      },
      {
        "@type": "ListItem",
        "position": 2,
        "name": project.title,
        "item": `https://clinkaeng.com/${locale}/projects/${project.id}`
      }
    ]
  };

  return (
    <div className="container max-w-4xl py-10 mx-auto px-4">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonForScript(jsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonForScript(breadcrumbJsonLd) }}
      />
      <ProjectDetailPanel project={project} loading={false} />
    </div>
  );
}

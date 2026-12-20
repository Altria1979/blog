import Image from "next/image";
import { blogConfig } from "@/blog.config";
import { Icon } from "@/components/icon";
import { tagLabel, type Locale } from "@/lib/i18n";
import { getPageMessages } from "@/lib/page-messages";

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}

export default function AboutPage({ locale = "zh" }: { locale?: Locale }) {
  const messages = getPageMessages(locale).about;
  const { projects, profiles, github, email } = blogConfig;
  return (
    <>
      <header>
        <h1 className="page-heading">{messages.title}</h1>
        <p className="page-description">{messages.welcome}</p>
      </header>
      <section className="surface">
        <div className="about-profile">
          <Image
            src={blogConfig.avatar}
            alt={messages.avatar(blogConfig.author)}
            width={88}
            height={88}
          />
          <div>
            <h2>{blogConfig.author}</h2>
          </div>
        </div>
        <div className="about-facts">
          {blogConfig.interests.map((interest) => (
            <span className="tag-chip" key={interest}>
              {tagLabel(interest, locale)}
            </span>
          ))}
        </div>
        <div className="prose">
          <h2>{messages.profileTitle}</h2>
          {messages.profile.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
          <h2>{messages.projectsTitle}</h2>
          <ul>
            <li>
              <ExternalLink href={projects.pokotype}>Pokotype</ExternalLink>
              {" ("}<ExternalLink href={projects.pokotypeMirror}>{messages.mirror}</ExternalLink>{") "}
              {messages.projects.pokotype}
            </li>
            <li>
              <ExternalLink href={projects.violetTalk}>Violet Talk</ExternalLink>{" "}
              {messages.projects.violetTalk}
            </li>
            <li>
              <ExternalLink href={projects.yomori}>Yomori</ExternalLink>{" "}
              {messages.projects.yomori}
            </li>
          </ul>
          <h2>{messages.interestsTitle}</h2>
          <ul>
            {messages.interests.map(({ title, description }) => (
              <li key={title}>
                <strong>{title}</strong>
                <br />
                {description}
              </li>
            ))}
          </ul>
          <h2>{messages.contactTitle}</h2>
          <p className="about-facts">
            <ExternalLink href={profiles.juejin}>{messages.profiles.juejin}</ExternalLink>
            <ExternalLink href={profiles.xiaohongshu}>{messages.profiles.xiaohongshu}</ExternalLink>
            {github && <ExternalLink href={github}><Icon name="github" /> GitHub</ExternalLink>}
            <ExternalLink href={profiles.yuque}>{messages.profiles.yuque}</ExternalLink>
            {email && <a href={`mailto:${email}`}><Icon name="mail" /> {messages.email}</a>}
          </p>
        </div>
      </section>
    </>
  );
}

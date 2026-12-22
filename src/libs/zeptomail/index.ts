import { SendMailClient } from "zeptomail";
import { logger } from "../../utils/logger";

// The client appends "v1.1/email/..." to the host, so keep only the host (ending in "/"). A URL
// with a path, e.g. "api.zeptomail.com/v1.1/email/template", would send every email there.
const url = `${(process.env.ZEPTO_URL || "api.zeptomail.com").split("/v1.1")[0].replace(/\/+$/, "")}/`;
const token = process.env.ZEPTO_TOKEN;

if (!token) {
  logger.warn("ZEPTO_TOKEN is not configured");
}

const client = new SendMailClient({ url, token: token || "" });

const defaultFrom = {
  address: process.env.ZEPTO_FROM_EMAIL || "noreply@bonafide.com.ng",
  name: process.env.ZEPTO_FROM_NAME || "Bonafide",
};

export async function clientSendMailWithTemplate({
  mail_template_key,
  email_address,
  name,
  merge_info,
}: {
  mail_template_key: string;
  email_address: string;
  name?: string;
  merge_info: Record<string, any>;
}) {
  try {
    const response = await client.sendMailWithTemplate({
      mail_template_key,
      from: defaultFrom,
      to: [
        {
          email_address: {
            address: email_address,
            name: name || email_address,
          },
        },
      ],
      merge_info,
    });

    logger.info("ZeptoMail sent successfully", {
      to: email_address,
      mail_template_key,
      response,
    });

    return response;
  } catch (error) {
    logger.error("ZeptoMail send error", {
      to: email_address,
      mail_template_key,
      error,
    });
    throw error;
  }
}

/** Sends an email with its own HTML instead of a template. */
export async function clientSendMail({
  email_address,
  name,
  subject,
  htmlbody,
}: {
  email_address: string;
  name?: string;
  subject: string;
  htmlbody: string;
}) {
  try {
    const response = await client.sendMail({
      from: defaultFrom,
      to: [{ email_address: { address: email_address, name: name || email_address } }],
      subject,
      htmlbody,
    });

    logger.info("ZeptoMail sent successfully", { to: email_address, subject });

    return response;
  } catch (error) {
    logger.error("ZeptoMail send error", { to: email_address, subject, error });
    throw error;
  }
}

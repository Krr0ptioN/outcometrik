# AWS API demo

This stack runs the API on one small EC2 instance. Releases briefly run a candidate container
alongside the active container for health-checked switching and graceful draining. It is for a
display-only school demo, not production or high availability.

## What it creates

- One Amazon Linux 2023 EC2 instance in one public subnet, with an encrypted 16 GiB root
  volume and IMDSv2 required.
- One security group open only on TCP 80 and 443. There is no SSH rule; use Systems Manager.
- GitHub Actions builds the API image on its hosted runner, publishes a commit-tagged image
  to the public GHCR package, then deploys the build's immutable digest. AWS never builds the
  image and EC2 pulls it anonymously.
- One GitHub OIDC role that can issue Systems Manager commands only to this EC2 instance. No
  long-lived AWS access keys are needed in GitHub.
- A pre-created Neon PostgreSQL database, a seven-day CloudWatch log group, a small dashboard,
  and monthly AWS budget alerts. The Neon URL is read from SSM Parameter Store as a SecureString.
- Nginx request controls: only the browser Origin `https://outcometrik.mardin.cc` is allowed
  when an Origin header is present; GET/HEAD/OPTIONS plus POST only for login/logout; a 1 MiB
  body limit; 5 requests/second per source IP with a burst of 20; and at most 10 concurrent
  requests per source IP. Tabular report exports are capped at 500 rows.

There is no ALB, NAT gateway, RDS, Redis, autoscaling, or second instance. The EC2 host runs
Nginx and one active API container, with a second container only during a release; Docker logs
go to CloudWatch. The container connects over TLS to Neon using its pooled connection URL.
The default Terraform state is local. Keep it
private, back it up securely, and do not run concurrent applies against it. The repository's
`seed_demo` command currently requires `DEBUG=true` and a local development database, so
deployment does not run it; prepare safe demo data separately before expecting populated
dashboards.

Requests with no Origin header are allowed because the existing Cloudflare-hosted Next.js app
proxies same-origin `/api/*` requests to this API and server-side proxy requests may omit Origin.
Origin and CORS checks restrict browser use but do not authenticate clients; non-browser clients
can forge the header. The request-rate limit reduces accidental/demo bursts; it is not DDoS
protection. The API is public demo data and must not contain private student data.

## Provision once

Requirements: Terraform 1.6+, AWS CLI credentials with permission to create the listed
resources, an AWS account where the selected EC2 type is eligible for your Free Tier, and an
existing Neon project/branch/database with a least-privilege application role.

From the repository root, run Terraform through `./tf`. It selects `infra/terraform`
automatically and loads the tracked, non-secret values from `infra/terraform/terraform.env`:

```sh
cp infra/terraform/terraform.local.env.example infra/terraform/terraform.local.env
# Set the two contact addresses in terraform.local.env.
./tf init
./tf fmt -recursive
./tf validate
./tf plan
./tf apply
```

`terraform.local.env`, `terraform.tfvars`, and Terraform state are ignored by Git. Do not commit
the local file or state. The tracked `terraform.env` contains only public configuration values;
the two email addresses are kept in the local override because they are personal contact details.
The `github_repository` value must exactly match the GitHub owner/repository used by the Actions
OIDC trust.

Before the first release deployment, create the SSM SecureString parameter named by the
`database_url_parameter_name` output. Store the Neon pooled PostgreSQL connection URL there,
including `sslmode=require` (and the connection parameters supplied by Neon). Do not put the
connection URL in Terraform variables or commit it; Terraform state should not contain this
database credential. The EC2 instance role can read only this parameter and the generated
Django signing key.

After apply:

1. Create a DNS A record for the output `api_domain` pointing to `public_ip`. Keep this record
   DNS-only if using a DNS proxy; the EC2 instance's public IPv4 can change when it is replaced.
2. Wait until DNS resolves to that IP, then connect with Systems Manager Session Manager and
   run the `certbot --nginx --non-interactive --agree-tos --redirect --email <tls_email> -d
   <api_domain>` command printed by cloud-init. Port 80 remains open for HTTP-to-HTTPS redirect
   and certificate renewal; application requests are served over HTTPS.
3. In GitHub repository **Settings → Secrets and variables → Actions → Variables**, set:
    - `AWS_REGION` to the Terraform `aws_region` output.
    - `AWS_DEPLOY_ROLE_ARN` to `github_deploy_role_arn`.
    - `AWS_INSTANCE_ID` to `instance_id`.
    - `AWS_DJANGO_SECRET_PARAMETER_NAME` to `django_secret_parameter_name`.
    - `AWS_DATABASE_URL_PARAMETER_NAME` to `database_url_parameter_name`.
    - `AWS_APP_LOG_GROUP` to `app_log_group_name`.
    - `API_UPSTREAM` to `https://outcometrik-api.mardin.cc` for the frontend deployment.
4. Merge a release commit to `main` whose commit message starts exactly with
   `chore(release):`. After CI succeeds, `CD/API` builds that exact commit on GitHub-hosted
   infrastructure, publishes its `sha-<commit>` tag to GHCR, then deploys the image digest
   returned by that build through Systems Manager. The SSM command extracts the non-secret rollout
   helper embedded in that image; ordinary API releases therefore do not update EC2 user data or
   require Terraform to replace the host. EC2 starts the image in the inactive slot,
   waits for the database-backed `/api/health/status` check, switches Nginx gracefully, verifies
   both the repository digest and container image ID, and only then removes the previous
   container after a drain interval. If health or routing validation fails, existing traffic
   remains on the previous container. Other commits do not build or deploy the API image. EC2
   pulls the public image without registry credentials.

Until the first successful `CD/API` run, Nginx returns 502 because the container has not been
deployed yet.

## Free Tier and cost controls

The default is `t3.micro`, 16 GiB gp3, one instance, and standard CPU credits (no unlimited-mode
CPU surplus). The ECR repository has been removed. Free Tier eligibility and duration depend
on the AWS account and current offer; CloudWatch ingestion, data transfer, the EBS root volume,
and public IPv4 can still incur charges. AWS currently lists public IPv4 at $0.005 per address
per hour. The default monthly budget is $10, with alerts at 50%, 80%, and 100%; at 100% actual
spend, an automatic AWS Budgets action stops this demo EC2 instance. Budget data is delayed and
spend may pass the threshold before the action runs; stopping EC2 does not stop charges for EBS,
CloudWatch, or other resources. The stopped instance remains stopped until manually started.
Its auto-assigned public IPv4 is released, so after restarting, update DNS and renew TLS if its
address changes. Check AWS Billing and Free Tier usage before applying and after deployment.

To tear down the demo, run `terraform destroy` from this directory. The Neon database is
external to Terraform and is not destroyed. Delete its SSM parameter separately when it is no
longer needed. GHCR images are also retained independently by GitHub.

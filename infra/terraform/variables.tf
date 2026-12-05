variable "aws_region" {
  description = "AWS region for the demo host and supporting resources."
  type        = string
  default     = "eu-central-1"
}

variable "project_name" {
  description = "Short prefix used for AWS resource names."
  type        = string
  default     = "outcometrik-demo"
}

variable "instance_type" {
  description = "One small x86_64 EC2 instance; confirm current Free Tier eligibility in your account."
  type        = string
  default     = "t3.micro"
}

variable "api_domain" {
  description = "DNS name for the API host. Point an A record at the instance public IP after apply."
  type        = string
  default     = "outcometrik-api.mardin.cc"
}

variable "tls_email" {
  description = "Email address used by Let's Encrypt for certificate expiry notices."
  type        = string
}

variable "allowed_origin" {
  description = "The only browser Origin accepted by the demo API reverse proxy."
  type        = string
  default     = "https://outcometrik.mardin.cc"
}

variable "github_repository" {
  description = "Canonical owner/repository allowed to assume the deploy role, e.g. Krr0ptioN/outcometrik."
  type        = string
}

variable "billing_email" {
  description = "Email address for monthly AWS budget alerts. Alerts do not stop resources."
  type        = string
}

variable "monthly_budget_usd" {
  description = "Monthly account cost alert threshold in USD. This is an alert, not a spending cap."
  type        = number
  default     = 10

  validation {
    condition     = var.monthly_budget_usd > 0
    error_message = "monthly_budget_usd must be greater than 0 USD."
  }
}

variable "app_log_retention_days" {
  description = "CloudWatch retention for application container logs."
  type        = number
  default     = 7
}

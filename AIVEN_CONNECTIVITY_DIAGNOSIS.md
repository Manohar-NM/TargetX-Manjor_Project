# TargetX — Aiven MySQL Connectivity Diagnosis Report
**Date**: November 26, 2026  
**Diagnosis Type**: Read-Only Network & DNS Investigation  
**Reported Error**: `ENOTFOUND mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com`  

---

## 1. Existing Configuration Audit (Sanitized)

*Credentials, passwords, and `.env` secrets were strictly masked and not printed.*

| Parameter | Configured Value | Status / Consistency |
| :--- | :--- | :--- |
| **Hostname** | `mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com` | Consistent across `server/db.ts` & `drizzle.config.ts` |
| **Port** | `18651` | Standard custom port assigned by Aiven Cloud |
| **Database** | `defaultdb` | Default database name for Aiven MySQL |
| **SSL / TLS Mode** | `REQUIRED` (`ssl-mode=REQUIRED`) | Required by Aiven MySQL |
| **CA Certificate** | `certs/aiven-ca.pem` | **Present** (`Test-Path certs\aiven-ca.pem` = `True`) |
| **Credentials** | Username & Password set | Configured in `DATABASE_URL` |

---

## 2. DNS Diagnostic Results

Four independent DNS resolution tests were executed:

### Test A: Windows DNS Client (`Resolve-DnsName`)
```powershell
Resolve-DnsName -Name mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com
```
* **Output**: `Resolve-DnsName : mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com : DNS name does not exist`
* **Error ID**: `DNS_ERROR_RCODE_NAME_ERROR` (NXDOMAIN / RCODE 3)

### Test B: Local DNS Resolver (`nslookup`)
```powershell
nslookup mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com
```
* **DNS Server**: `10.180.109.199`
* **Output**: `*** UnKnown can't find mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com: Non-existent domain`

### Test C: Google Public DNS (`8.8.8.8`)
```powershell
nslookup mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com 8.8.8.8
```
* **DNS Server**: `dns.google` (`8.8.8.8`)
* **Output**: `*** dns.google can't find mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com: Non-existent domain`

### Test D: Cloudflare Public DNS (`1.1.1.1`)
```powershell
nslookup mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com 1.1.1.1
```
* **DNS Server**: `one.one.one.one` (`1.1.1.1`)
* **Output**: `*** one.one.one.one can't find mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com: Non-existent domain`

### Control Check: Parent Domain (`aivencloud.com`)
```powershell
nslookup aivencloud.com 8.8.8.8
```
* **Output**: Resolved successfully to multiple AWS/CloudFront IP addresses (`52.84.118.112`, `52.84.118.84`, etc.).

---

## 3. TCP Port Connectivity Check

```powershell
Test-NetConnection -ComputerName mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com -Port 18651
```
* **Result**:
  ```text
  WARNING: Name resolution of mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com failed
  ComputerName   : mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com
  RemoteAddress  : 
  PingSucceeded  : False
  ```
* **Status**: TCP connection cannot be attempted because the hostname does not resolve to an IP address on any public or private nameserver.

---

## 4. Root Cause Determination

| Potential Cause | Assessment | Evidence |
| :--- | :--- | :--- |
| **Local DNS / Network Issue** | **RULED OUT** | Global internet connectivity is active; parent domain `aivencloud.com` resolves instantly. Furthermore, global authoritative public resolvers (`8.8.8.8` and `1.1.1.1`) return authoritative `NXDOMAIN`. |
| **Aiven Service Stopped / Powered Off** | **HIGHLY LIKELY** | Aiven dynamically removes DNS records from their nameservers whenever a service is powered off, paused, or suspended due to inactivity/billing. |
| **Outdated / Changed Hostname** | **HIGHLY LIKELY** | If the service was recreated, upgraded, or migrated in the Aiven Console, Aiven assigns a new service URI with a different subdomain hash/identifier. |
| **Service Deleted / Expired** | **POSSIBLE** | If the service was deleted or an evaluation tier expired, the domain is permanently decommissioned. |

---

## 5. Recommended Next Actions

1. **Check Service Status in Aiven Console**:
   - Log into [console.aiven.io](https://console.aiven.io).
   - Navigate to the project (e.g. `nmmanu219-ed5c`) and select the MySQL service.
2. **Action Based on Console State**:
   - **If "POWERED OFF" / "STOPPED"**: Click **Power On** (or resume service). Aiven will re-publish the DNS record within 1–2 minutes.
   - **If "RUNNING" with a new hostname or port**: Copy the new **Service URI** from the Overview tab. Update the `DATABASE_URL` in `.env` accordingly.
   - **If the service was deleted**: Create a new MySQL service, download the corresponding `aiven-ca.pem` into `certs/aiven-ca.pem`, and update `.env`.
3. **Verify Restoration**:
   - Run `Resolve-DnsName -Name <active-hostname>` in PowerShell until an IP address is returned.
   - Run `npx drizzle-kit push` to apply the pending migration (`drizzle/0001_omniscient_invaders.sql`).

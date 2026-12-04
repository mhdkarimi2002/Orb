# Request Lab — Product and Engineering Specification

**Status:** Proposed implementation specification  
**Scope:** Browser-based, topology-driven network and full-stack web application simulator, from URL entry to rendered page  
**Primary audience:** Networking students, software engineers, DevOps engineers and technical instructors  
**Current release:** Traditional client/server networking only (no Docker or Kubernetes)

## 1. Product vision

Build an interactive educational laboratory inspired by the topology-building workflow of Cisco Packet Tracer, the packet-inspection workflow of Wireshark, the request-building workflow of Postman, browser network inspection inspired by Chrome DevTools, and correlated application tracing inspired by OpenTelemetry.

A learner must be able to construct a network from an empty workspace, configure devices and links, generate traffic, control simulation time, inspect protocol messages and diagnose failures. The same workspace must support everything from a direct HTTP request to a multi-network HTTPS request passing through routers, a firewall and a reverse proxy before reaching an authenticated API.

The central learning question is:

> What happens from a user entering a URL or interacting with a website to the final rendered page or returned data, and how does changing infrastructure, browser state, protocol settings or application configuration alter that behavior?

The product must explain the mechanisms, not just animate a fixed sequence of messages.

### 1.1 Product principles

- **User-defined topology first:** presets are optional starting points, not the only executable networks.
- **Configuration drives behavior:** events must be derived from device state, topology, protocol state and user actions. No hardcoded end-to-end trace for each preset.
- **Inspectable layers:** users can move from a topology view to a specific interface, frame, packet, connection, TLS handshake or application event.
- **Causality:** every event explains why it occurred, what caused it and what state changed.
- **Reproducibility:** the same topology, settings, actions and random seed yield the same result.
- **Honest simulation:** distinguish modeled wire traffic from internal events, educational plaintext from observable ciphertext, and simulated time from measured latency.
- **Progressive complexity:** make a two-device network approachable without preventing advanced custom networks.
- **Offline-first:** no external service, account, cloud infrastructure or elevated host privileges required for the initial release.

## 2. Scope and release boundaries

### 2.1 In scope

1. Networking foundations: Ethernet, IPv4, subnetting, routing, ARP, ICMP, DNS, TCP, UDP, sockets, firewall behavior and NAT.
2. HTTP and HTTPS: request/response semantics, headers, methods, status codes, connection reuse, cookies, caching and proxies.
3. SSL/TLS: cryptographic concepts, X.509, PKI, trust, TLS 1.3, server authentication, mTLS and TLS termination.
4. Authentication: passwords, HTTP Basic, API keys, server-side sessions, bearer tokens, JWT validation and selected OAuth 2.0/OIDC flows.
5. Authorization: RBAC, ACL and ABAC; scopes, resource ownership and deny decisions.
6. End-to-end traditional client/server flows and observable failure scenarios.
7. A reusable topology editor, simulation engine, packet inspector, request builder, connection inspector and educational explanations.
8. Per-client virtual browser, URL navigation, basic website rendering, resource fetching and browser network waterfall (M1).
9. Configurable web/API endpoints, application processing, database/cache dependencies and correlated full-stack traces (M1–M2).
10. Conceptual browser/OS internals, DOM/CSSOM, layout/paint, redirects, cookies, browser caching and safe declarative interactions (M1–M3).

### 2.2 Explicitly out of scope for the current release

- Docker, Kubernetes, container orchestration, CNI and service meshes.
- Real host packet capture, arbitrary external network scanning, raw sockets or privileged network operations.
- Running arbitrary user-supplied server code, shell commands, SQL or JavaScript; implementing a general-purpose browser engine, executing untrusted HTML, or navigating real external websites from a virtual browser.
- Full Ethernet switching standards, dynamic routing protocols, IPv6, BGP, VLANs, real cryptographic key management or general-purpose operating system emulation.
- Full HTTP/2, HTTP/3, QUIC or TLS 1.2 wire-level emulation in the initial milestone. These may be added as explicitly scoped later modules.
- PCAP import/export until a real byte-level capture format is implemented. JSON simulation trace export is supported first.
- Multiplayer collaboration, cloud accounts, billing or persistent server-side storage.

**Important:** this is a discrete-event educational simulator, not a network emulator. It does not claim interoperability with real protocol implementations or produce actual captured traffic.

## 3. User experience and primary workflow

The main screen is a laboratory workspace, not a content-heavy landing page.

1. Create a blank project or load an editable example.
2. Drag devices from a palette onto the topology canvas.
3. Connect specific device interfaces with links.
4. Configure interfaces, addresses, routes, DNS, listeners, firewall policies, certificates and access policies as appropriate.
5. Select a client and open its virtual browser or request/traffic generator.
6. Enter a simulated website URL and press Enter, or choose a destination/protocol and configure request parameters. Optionally interact with a demo page, submit a form or use synthetic credentials.
7. Validate the network. Fix structural errors or intentionally retain valid but broken configurations for troubleshooting.
8. Run in real-time playback or step mode.
9. Inspect traffic on a selected link/interface, inspect protocol fields and internal state, and follow the causal chain of events.
10. Pause, modify configuration in edit mode, reset or run again, compare results, and export the project or trace.

A successful request is not required for a valid lab. A disconnected link, wrong route, missing DNS record or invalid certificate can be an intentional experiment.

## 4. Workspace and interface design

### 4.1 Layout

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Request Lab   Project ▾   Undo / Redo   Edit / Simulate   Save / Export  │
├───────────────┬───────────────────────────────────┬──────────────────────┤
│ Device palette│ Topology canvas                   │ Device / link config │
│               │                                   │                      │
│ Clients       │ Client ─ Switch ─ Router ─ Server │ Interfaces           │
│ Switches      │                  │                │ IP configuration     │
│ Routers       │                  DNS              │ Routes / policies    │
│ DNS servers   │                                   │ Services / TLS       │
│ Proxies       │ Pan / Zoom / Fit / Minimap         │ Authentication       │
├───────────────┴───────────────────────────────────┴──────────────────────┤
│ ▶ Play  ⏸ Pause  Step  Reset  Speed  |  Time  |  Capture point  | Filter  │
├─────────────────────────────────────┬────────────────────────────────────┤
│ Packet list / event timeline        │ Protocol inspector                 │
│ # Time Source Destination Protocol  │ Ethernet / IP / TCP / TLS / HTTP   │
│ ...                                 │ Field details and explanations     │
├─────────────────────────────────────┴────────────────────────────────────┤
│ Tabs: Browser | Network | Requests | Connections | State | Sequence | Logs │
└──────────────────────────────────────────────────────────────────────────┘
```

Desktop-first, responsive on smaller displays. Panels are collapsible and resizable. A presentation mode enlarges the topology and event details, hides advanced configuration and allows keyboard stepping.

### 4.2 Topology editor — mandatory MVP capability

- Start with a genuinely empty canvas.
- Drag supported devices from a searchable palette; allow click-to-add as a keyboard-friendly alternative.
- Move, rename, duplicate and delete devices; connect and disconnect interfaces.
- Pan, zoom, fit view, multi-select, align and snap to grid.
- Show device type, label, interface names, link state and optional address labels.
- Links bind to interface identifiers, not just device identifiers. A physical port may connect to at most one link in the initial model.
- Clicking a device opens its configuration and runtime state. Clicking a link opens its properties and capture view.
- Support at least 30 devices and 50 links per project as an initial performance target; no fixed client/router/server count.
- Allow multiple clients, servers, routers, switches, DNS servers, firewalls and reverse proxies.
- Support undo/redo of edits and automatic local saving. No configuration edits while the simulation is actively running; stop/reset to edit. Visual-only layout changes may be permitted during pause.
- Presets must be ordinary editable topology documents, using exactly the same engine as blank projects.

### 4.3 Editing vs simulation

**Edit mode:** change topology, link properties and persistent configuration. Validation runs after relevant edits.

**Simulation mode:** freeze a configuration snapshot. View runtime state, inject supported traffic and advance the simulated clock. Reset clears runtime state but preserves the project configuration. A new request in an existing run may reuse DNS cache, ARP cache, connections, cookies and sessions according to protocol rules.

Separate **restart playback** (replay an existing trace) from **reset simulation** (reinitialize state and recompute events).

## 5. Device library and configuration

Use distinct persistent configuration and ephemeral runtime state. Every device has a stable ID, type, label and canvas position. Network-capable devices expose one or more interfaces with stable IDs.

| Device | User configuration | Simulated behavior / runtime inspection |
|---|---|---|
| Client / workstation | Interfaces, IPv4/CIDR, MAC, default route, DNS resolver, trust store, request parameters | DNS/ARP cache, TCP connections, TLS state, cookie jar, token store, browser history, resource cache, page state and application requests |
| Ethernet switch | Number of ports, port administrative state | MAC learning table, known-unicast forwarding, unknown-unicast and broadcast flooding |
| IPv4 router | Multiple interfaces, CIDRs, static routes, default route, forwarding toggle | Longest-prefix match, ARP cache, forwarding, TTL decrement, ICMP errors |
| Firewall / NAT gateway | Interfaces, routes, ordered allow/drop/reject rules, stateful flag, SNAT/DNAT rules | Rule matches, connection tracking, translation mappings, packet drops/rejects |
| DNS server | Listening address, port, zones, A/CNAME records, TTL, optional forwarding/upstream resolver | Query/response, cache, NXDOMAIN/SERVFAIL, modeled UDP/TCP fallback |
| Application server | Interfaces, routes, listener address/port, TLS profile, endpoints, response rules, auth settings | Socket/listener matching, TCP/TLS state, request parsing, authentication, authorization, response generation |
| Web / API server (application server roles) | Virtual hosts, pages, static resources, API routes, declarative actions, authentication and optional dependency references | Website/resource responses, application spans and API data; roles may coexist on one node |
| Database server (M2) | Interfaces, listener, synthetic datasets, permitted named operations, demo service identity, processing delay | Modeled queries, results, errors and independent network connections |
| Cache server (M2) | Interfaces, listener, keys/values, TTL, capacity and failure settings | Modeled cache hits/misses, expiry and independent backend exchanges |
| DNS resolver / authoritative roles (M1/M3) | Local zone records in M1; independent resolver, delegation and authoritative zone roles in M3 | Configured local resolution initially; explicit recursive/iterative exchanges later |
| Reverse proxy / load balancer | Frontend listeners, host/path rules, upstream addresses/ports, timeout, TLS mode, backend selection | Distinct downstream/upstream connections, routing, TLS termination/re-encryption, upstream failures |
| Identity provider | Issuer, registered demo clients, redirect URIs, users, scopes, token policies and signing-key identifiers | Authorization code issuance, simulated login, token issuance and validation metadata |
| Certificate authority / trust manager | Root/intermediate CA entries, issued certificate profiles, validity and trust settings | Configurable trust material and educational certificate issuance; not an inline traffic hop |

Release staging: client, switch, router, DNS and application server (web and API roles) are required in M1; firewall/NAT, reverse proxy and database/cache nodes in M2; independent DNS delegation/recursive roles, identity provider and richer PKI/CA tools in M3. Basic TLS trust configuration is required in M1 without needing a CA node. These stages are described in section 18.

### 5.1 Interfaces and links

Interface configuration: name, MAC (generated by default, editable for experiments), IPv4 address/prefix where relevant, administrative state, MTU (default 1500; advanced fragmentation behavior may be deferred). Switch ports are L2-only in M1.

Link configuration: endpoint interfaces, enabled state, one-way propagation delay in milliseconds, optional bandwidth, loss model and seed. Default links are bidirectional Ethernet. Advanced bandwidth, queuing and loss controls must be disabled until their engine behavior is implemented.

### 5.2 Network configuration validation

- Reject malformed addresses, invalid CIDR prefixes, missing interface references, impossible port assignments, dangling links and invalid configuration schemas.
- Warn about duplicate addresses within the same modeled broadcast domain, incompatible subnets, missing routes, unreachable DNS configuration and mismatched listeners where detectable.
- Detect L2 loops and refuse to run unsupported cyclic switched domains in M1 (no STP simulation).
- Do not silently add default routes, DNS answers, interfaces or connections to fix a user's lab.
- Do not reject runnable failure scenarios merely because a destination is unreachable.

## 6. Traffic and request builder

The user selects a source client, an action and configurable parameters. Multiple clients must be able to initiate independent requests during a simulation (sequential actions required in M1; overlapping flows in M2).

| Action | User inputs |
|---|---|
| Browser navigation (M1) | Source client, HTTP(S) URL, optional synthetic credentials and browser state |
| Browser interaction (M1/M2) | Link, refresh, back/forward, declared form or API action; login/logout in M2 |
| ARP query | Source interface, target on-link IPv4 |
| ICMP ping | Target hostname/IP, count, timeout |
| DNS lookup | Resolver, hostname, record type (A/CNAME initially), timeout |
| TCP connect | Target hostname/IP, port, optional source port, timeout |
| UDP send | Target IP/hostname, port, sample payload |
| HTTP request | Scheme, HTTP version, hostname/IP, port, method, path, query, headers, body |
| HTTPS request | HTTP parameters plus TLS settings, trust store, client certificate where supported |
| Authentication / identity flow | Demo credentials, session/API key/bearer mode, OAuth/OIDC client settings where supported |

HTTP request builder includes editable headers, body (JSON/text/form where modeled), cookies, auth settings, follow-redirects toggle and connection reuse toggle. Use valid synthetic credentials only. Never request real passwords, access tokens or private keys.

Methods: GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS. Model response status, headers and body. Hostname, HTTP Host and TLS SNI must be separate configurable concepts with sensible defaults; hostname verification must remain distinct from SNI.

Request result includes status/error, response headers, body, simulated timing breakdown, connection ID, selected endpoint and link to correlated events.

### 6.1 Virtual browser — mandatory MVP capability

Each client device must expose a simulated browser in addition to the protocol-level request builder. The browser is not the host browser and must never navigate to actual network destinations. Users select a device, open its browser, type an HTTP(S) URL, press Enter, and see a simulated website or a meaningful error. The URL must be resolved using the selected client's configuration and the user-built network, not the host's DNS or fetch API.

M1 requirements:

- Address bar, Go/Enter, refresh, back/forward, loading status, current URL, security indicator, clear simulated DNS/ARP/resource state controls (clearly distinguish what each clears), and a safe page preview. Keep navigation history, connections, cookies and resource state isolated per client.
- Parse scheme, hostname, optional explicit port, path, query and fragment. Default an empty HTTP path to `/`, derive default ports 80/443, and never send the fragment in the request. Reject unsupported schemes visibly. For a bare hostname use a documented default scheme; make it clear that this is a simulator convention, not a universal browser behavior. Search-engine suggestions and omnibox search are out of scope.
- Navigate by DNS lookup (unless using an IP literal or valid cached resolution), route/neighbor resolution, TCP establishment or eligible reuse, TLS for HTTPS, HTTP request, response, resource discovery and page completion. Every network operation uses existing protocol handlers and actual topology links; a browser is another producer of engine actions, not a separate shortcut.
- Render a restricted declarative page tree with text, headings, tables, links, images from approved synthetic assets, buttons and forms. A user-configured document must have visible content derived from the simulated response; no static success screen independent of the returned data.
- Support at least an HTML document model, CSS resource, image resource, a script-resource placeholder and one declarative API-fetch action. Each referenced resource is independently requested via the simulated network, with its own status, timings and connection correlation. Script resources can be fetched but are never executed as arbitrary code. M1 can fetch resources sequentially; M2 may schedule bounded concurrent requests.
- Support relative and absolute HTTP(S) links within the modeled network, a GET/POST form with synthetic fields, and a declared button that fetches a configured JSON endpoint and updates a named page region. No arbitrary JavaScript interpreter, third-party scripts or real network access. The HTTP request builder remains available for advanced manual header/body tests.
- Show a browser error for DNS, routing, connection and certificate failures and an appropriate page/response for HTTP errors. Partial page load must remain distinguishable from failure of the main document; an unavailable image or API must not be reported as a successful resource fetch.
- Expose certificate details from the endpoint TLS state, not from a real certificate query. The security indicator denotes modeled transport/trust, not whether a website is trustworthy in general. Invalid certificates block ordinary HTTP requests; no bypass in M1.
- Implement bounded 301/302/303/307/308 redirects with documented method handling (303 normally changes non-HEAD to GET; 307/308 preserve method/body; explicitly document POST handling for 301/302). Each redirect creates a new navigation request as appropriate. Prevent loops and avoid forwarding synthetic credentials across origins by default.
- M1 may use DNS/ARP caching and simple eligible HTTP connection reuse. Full HTTP cache freshness/validation, session cookies, HSTS, browser security policy and advanced rendering are staged below; controls for unsupported behavior must not imply it is implemented.

### 6.2 Complete browser-to-website lifecycle

The primary end-to-end teaching scenario is a cold HTTPS navigation over TCP. An illustrative sequence (actual events depend on configured routes, caches and devices):

```text
User enters URL / presses Enter
  -> Browser parses URL; checks supported cached state
  -> OS resolver / DNS; routing and neighbor resolution for DNS traffic
  -> Destination address selection; route and next-hop resolution
  -> Socket / TCP SYN, SYN-ACK, ACK (or reusable connection)
  -> TLS negotiation, server identity verification, key establishment
  -> HTTP GET with appropriate headers and credentials
  -> Optional firewall/NAT/proxy actions at their actual network positions
  -> Server listener, receive buffer, TLS endpoint, HTTP parser
  -> AuthN / AuthZ where required; endpoint handler
  -> Optional dependency calls (API, database, cache)
  -> HTTP response; reverse network path; client TLS/HTTP processing
  -> Document parsing; discover CSS, scripts and images
  -> Additional network exchanges and declarative API actions
  -> Page state update; conceptual layout/paint; rendered preview
```

This is not a fixed ordered trace: routing and ARP occur whenever a packet needs them, DNS is a separate exchange, proxies may establish their own connections, cached or reused connections skip work, and authentication is not mandatory for public resources. Model socket creation and delivery as endpoint/internal events; optionally expand kernel send/receive queues, NIC/DMA/NAPI and system call explanations in M2 without claiming OS emulation.

### 6.3 Website and application configuration

The application-server inspector must support editable virtual hosts, document/resource routes, response headers/status/MIME type, body or declarative document tree, processing delay, public/protected rules and named safe actions. Supply an editable demo store or dashboard with `/`, `/styles.css`, `/app.js`, `/logo.svg`, `/api/products`, and a form action. Use synthetic product/user data. The user can build the same configuration from an empty project.

Use a validated, versioned schema for `Website`, `Resource`, `PageNode`, `BrowserAction`, `EndpointRule`, and `DependencyCall`. Page nodes may bind only to explicitly named values in modeled responses; validate types and limits. Render using safe UI components and escaped text. Never use raw HTML insertion or evaluate script strings. If supporting a restricted HTML import later, parse inertly, allowlist tags/attributes and strip executable or external content. All virtual URLs map to simulated addresses only.

M2 adds configurable backend dependency calls: an API endpoint can perform a named, allowlisted query against an independently placed database or consult a cache node. Requests use the topology, connection state and appropriate synthetic credentials; show actual modeled network exchanges separately from logical query/handler events. Support a small data model (read/list/filter and optional bounded mutations), configurable latency, empty/error results, cache miss/expiry and unavailable dependencies. No real SQL, database drivers, arbitrary server code or external access. Co-located operations may be internal events, not fictitious packets. Application outcomes for dependency failures are configurable and must not automatically be labeled HTTP 502/504.

### 6.4 Browser resource and rendering milestones

M1: conceptual document parsing, resource discovery, safe preview and visible resource outcomes. M2: browser cache (fresh hits, stale validation, ETag/304), cookie/session scope and expiry, login/logout, bounded concurrent loads, optional modeled compression, and conceptual DOM/CSSOM/layout/paint/compositing steps with dependency-aware ordering. M3: richer browser policies (same-origin, CORS, mixed content, HSTS and cookie SameSite behavior) and OIDC login/redirect flows. Document each supported subset and avoid equating CORS with authorization or browser security with server-side permissions. Browser rendering is an educational state model, not an implementation of Chromium or Firefox.

## 7. Simulation architecture

### 7.1 Engine design

Implement a deterministic discrete-event simulator in pure TypeScript, independent of the UI. Do not generate a static list of DNS/TCP/TLS/HTTP events from a selected scenario name. Devices consume events and schedule new events according to configuration and protocol state.

```text
User action
    ↓
Immutable configuration snapshot + mutable runtime state
    ↓
Priority queue ordered by (simulatedTime, insertionSequence)
    ↓
Protocol/device handler
    ├── Update state
    ├── Emit observable frame or internal event
    └── Schedule future events and timers
    ↓
Trace store / state snapshots / UI playback
```

Required concepts:

- Virtual clock independent of animation speed and wall-clock time.
- Stable tie-breaking for events at the same simulated time.
- Seeded pseudo-randomness for loss and other randomized models.
- Device handlers, transport state machines, protocol decoders and application handlers as independently testable modules.
- Per-interface link transmission; frames traverse actual connected topology edges.
- Correlation IDs for action, navigation, resource request, flow, connection, frame, application span and causality. Each resource uses its own request ID, linked to the parent navigation; backend dependency spans link to the initiating request.
- Timeouts and retries represented as scheduled events, with cancellation when completed.
- Run limits (event count, virtual time and queue size) to avoid infinite simulations. Stop with an intelligible diagnostic rather than hanging.
- Browser worker for simulation execution when beneficial; UI reads batches of trace events and snapshots.
- Back/forward inspection through stored events or deterministic replay; rewinding must not silently corrupt live protocol state.

### 7.2 Suggested domain model

```ts
type Id = string;

type DeviceType =
  | 'client' | 'switch' | 'router' | 'firewall'
  | 'dns' | 'server' | 'proxy' | 'idp' | 'ca'
  | 'database' | 'cache'; // server and DNS roles are configuration variants

interface Project {
  schemaVersion: number;
  id: Id;
  name: string;
  seed: number;
  devices: Device[];
  links: Link[];
}

interface Device {
  id: Id;
  type: DeviceType;
  label: string;
  position: { x: number; y: number };
  interfaces: InterfaceConfig[];
  config: DeviceConfig; // discriminated union by device type
}

interface InterfaceConfig {
  id: Id;
  name: string;
  mac: string;
  ipv4?: string; // CIDR notation
  enabled: boolean;
  mtu: number;
}

interface Link {
  id: Id;
  a: { deviceId: Id; interfaceId: Id };
  b: { deviceId: Id; interfaceId: Id };
  enabled: boolean;
  latencyMs: number;
  lossProbability?: number;
  bandwidthBps?: number;
}

type EventKind =
  | 'wire_tx' | 'wire_rx' | 'internal' | 'timer'
  | 'state_change' | 'drop' | 'application';

interface TraceEvent {
  id: Id;
  timeMs: number;
  sequence: number;
  kind: EventKind;
  protocol: string;
  deviceId?: Id;
  interfaceId?: Id;
  linkId?: Id;
  frameId?: Id;
  flowId?: Id;
  connectionId?: Id;
  parentEventId?: Id;
  summary: string;
  details: Record<string, unknown>;
  explanation: string;
  outcome?: 'success' | 'failure' | 'pending';
}
```

The above is a conceptual interface, not a complete schema. Define the actual discriminated configuration, packet and event types in the implementation. Runtime state is separate from project data. Use schema validation on imported projects.

### 7.3 Packet visibility rules

A frame observed on a link is distinct from an internal routing, firewall, TLS-verification or authorization event. The same packet may be observed at multiple capture points; the UI must not imply that these are separate end-to-end transmissions. Routers produce new link-layer encapsulation when forwarding. NAT mappings and proxy connections preserve causal relationships without falsely sharing a single transport connection.

Initial protocol objects represent modeled fields, not serialized wire bytes. Do not show fake hexadecimal packet dumps or label a logical message as a physical packet unless the byte representation is actually implemented. Annotate grouped or simplified protocol events explicitly.

## 8. Networking protocol behavior

### 8.1 Ethernet and ARP

- Switch learns source MAC-to-port mappings and forwards known unicast accordingly.
- Broadcast and unknown unicast flood eligible ports other than ingress.
- IPv4 hosts select local destination or next-hop router using routing configuration; ARP resolves that on-link next-hop address.
- ARP request/reply, cache lookup, expiry and timeout are inspectable.
- ARP frames are not routed across IP networks. Loopback traffic does not traverse a physical Ethernet link.

### 8.2 IPv4, routing and ICMP

- Implement connected routes, configured static routes, default route and longest-prefix match.
- Each router decrements TTL and re-encapsulates the forwarded packet for its next hop.
- Show selected route, next hop, outgoing interface and reason for forwarding or dropping.
- Support ICMP echo request/reply and modeled destination unreachable/time exceeded errors where applicable.
- Missing route, disabled forwarding, unreachable next hop and routing loops must produce appropriate failures. TTL bounds routed loops.
- IPv4 fragmentation and PMTUD are deferred; if MTU is configurable before implementation, explicitly model an oversize drop rather than imply full fragmentation support.

### 8.3 DNS

- Model local hosts/cache lookup where enabled, configured resolver, query, response, TTL and positive/negative caching.
- A configured DNS server answers from its zone or supported forwarding behavior. CNAME resolution must detect loops.
- DNS requests traverse the actual network; DNS is not an inline hop in the HTTP connection.
- DNS failures stop hostname-based connection initiation unless a valid cached answer or explicit address override exists.
- Initial release: A/CNAME, UDP queries and explicit timeout/NXDOMAIN behavior. Add TCP fallback and recursive root/TLD/authoritative hierarchy as later enhancements.
- Resolver cache and simulated TTL are tied to virtual time.

### 8.4 TCP

- Model separate listening and connected sockets, address/port binding, ephemeral client ports and four-tuple identity.
- Implement normal SYN → SYN-ACK → ACK establishment, sequence/acknowledgment tracking and ordinary FIN/RST closure.
- Closed port on a reachable host can yield RST; silently dropped traffic can yield retransmission and timeout. These are different failure cases.
- Carry application bytes/messages through an explicitly simplified segment/stream model; support stream reassembly and configurable loss/retransmission in M2.
- Include basic TCP states (LISTEN, SYN-SENT, SYN-RECEIVED, ESTABLISHED, closing states, TIME-WAIT).
- Explain byte-oriented sequence numbers and ACK semantics. SYN and FIN consume sequence space. ACK does not prove business logic success.
- Basic reliable handshake in M1; advanced windowing, congestion control, SACK and realistic algorithms are deferred. Do not claim complete RFC-conformant TCP.

### 8.5 UDP

- Discrete datagrams, source/destination ports, no built-in TCP handshake or retransmission.
- Route and forward UDP traffic through the same network engine.
- UDP listener receives matching datagrams; absent listener may generate modeled ICMP port unreachable.

### 8.6 Firewall and NAT (M2)

- Ordered rules with source/destination CIDR, transport protocol, ports, direction and action: allow, drop or reject.
- Explicit default policy and logged rule matches.
- Optional stateful return-traffic handling based on a modeled connection table.
- SNAT/DNAT and address/port mappings with reverse translation on return packets.
- NAT is not an application proxy. Ordinary NAT must not inspect HTTP host/path or authenticate users.
- Document the simplified order of firewall/routing/NAT hooks; do not imply exact Linux Netfilter internals unless explicitly modeled.

## 9. HTTP and HTTPS behavior

### 9.1 HTTP/1.1 (M1)

- Request line, Host, headers, optional body; response status line, headers and optional body.
- Implement configurable endpoint matching by method and path, default response rules and HTTP semantics for common statuses.
- Support 200, 201, 204, 301/302/303/307/308, 304, 400, 401, 403, 404, 405, 500, 502, 503 and 504 where relevant to the implemented device.
- Respect HEAD and bodyless status semantics; show 405 with Allow where applicable and 401 with appropriate WWW-Authenticate challenge for implemented schemes.
- Demonstrate persistent connections and separate request state from transport state.
- Show plaintext request/response fields at capture points for unencrypted HTTP.

### 9.2 Additional HTTP behaviors (M2–M3)

- Cookies and session state; cache freshness, ETag and conditional requests; advanced redirect interactions. Basic bounded browser redirects and method handling are required in M1 (section 6.1).
- Configurable backend response delay and errors.
- Reverse proxy host/path matching, backend selection, connection reuse and separate connection lifetimes.
- Model TLS termination (TLS client-to-proxy, plaintext upstream) and re-encryption (independent TLS upstream session). Passthrough is a separate L4 feature in M3 and must not perform decrypted HTTP path routing.
- Explain 502/503/504 as configurable proxy/application outcomes rather than universal responses for every upstream failure.
- HTTP/2 and HTTP/3 may be comparison/teaching views before protocol engine support. Do not offer a working protocol selector for unimplemented protocols.

## 10. TLS, cryptography and PKI

### 10.1 TLS 1.3 full handshake (M1)

Model the normal certificate-authenticated (EC)DHE full handshake over an established TCP connection:

1. ClientHello: supported versions, cipher suites, key share, SNI and ALPN.
2. ServerHello: selected parameters and server key share.
3. Derive modeled handshake secrets; subsequent handshake messages are protected.
4. EncryptedExtensions, Certificate, CertificateVerify, Finished.
5. Client validates certificate chain, identity, validity period and modeled signature/handshake proof.
6. Client Finished; application traffic keys established.
7. Encrypted HTTP request/response and modeled closure.

Represent cryptographic values symbolically; no claim that real encryption or real certificate signatures were generated. No 0-RTT or session resumption in M1. Use a configured wall-clock reference for certificate validity, plus virtual elapsed time where needed.

### 10.2 Certificates and trust

Configurable certificate metadata: subject, issuer, SAN DNS/IP entries, validity start/end, public-key identifier, signing-key identifier, modeled signature validity and CA constraints. Trust store contains trusted CA IDs and optional explicit leaf trust if that feature is supported.

Show a chain of trust with leaf/intermediate/root, validation results and a precise failure reason: untrusted issuer, expired/not-yet-valid certificate, hostname mismatch, broken chain or invalid modeled proof. A presented root is not automatically trusted. Private keys never appear as wire fields.

### 10.3 Observability and visibility

At an ordinary network capture point, HTTPS application data is shown as encrypted TLS application data. Post-ServerHello handshake details are protected in the default TLS 1.3 model. Provide a separate endpoint/decrypted educational inspector to reveal modeled HTTP and TLS internals; clearly label it as endpoint knowledge, not what a passive observer could see.

Teach confidentiality, integrity, authentication, symmetric encryption, signatures, key exchange, SNI vs Host vs ALPN, and forward secrecy. Explanations must distinguish key agreement from encryption and authentication.

### 10.4 Later TLS features (M2–M3)

- TLS version/cipher incompatibility scenarios, richer certificate constraints and server certificate selection based on SNI.
- Mutual TLS: CertificateRequest, client Certificate/CertificateVerify and server trust/identity checks; application authorization remains separate.
- TLS termination, re-encryption and passthrough comparison.
- TLS 1.2 comparison, resumption and other advanced modes only after explicit implementation.

## 11. Authentication

Authentication is identity verification. Differentiate credential types, factors, protocols, session mechanisms and token formats. Do not treat JWT as an authentication protocol or OAuth as authentication by itself.

| Mechanism | Required educational behavior | Stage |
|---|---|---|
| None / anonymous | Public endpoint and protected endpoint comparison | M1 |
| HTTP Basic | Authorization header, base64 is not encryption, valid/invalid credentials, challenge | M1 |
| API key | Configurable header, key-to-principal mapping, invalid/revoked key | M1 |
| Bearer token | Token lookup or modeled validation, expiry, issuer/audience where relevant | M1 |
| Server-side session | Login, session creation, Set-Cookie, subsequent Cookie, logout/expiry | M2 |
| JWT access token | Header/payload/signature representation, modeled signature and claim checks; not encrypted by default | M2 |
| mTLS | Verified client certificate identity mapped to a principal | M3 |
| OAuth 2.0 Authorization Code + PKCE | Browser redirects, code challenge/verifier, token endpoint exchange, access token | M3 |
| OAuth 2.0 Client Credentials | Confidential client authentication, service identity, access token | M3 |
| OpenID Connect | ID token vs access token, issuer/audience/nonce checks where applicable, SSO session | M3 |
| SAML, Kerberos, MFA, passkeys | Explanatory comparisons initially; executable scenarios are future work | Future |

Use synthetic user identities and credentials. Configure users, key/token records, roles, scopes and identity mappings through the device inspector. Do not store actual secrets; all exported project data is demo-only. Model password verification without suggesting plaintext password storage is acceptable in production. Token and PKI values are symbolic and must be visibly labeled as such.

Authentication inspector shows credential source, selected scheme, validation checks, resolved principal and failure reason. Ordinary unauthenticated access to a protected endpoint produces an appropriate challenge/401 in the modeled app. Missing or invalid authentication is not always identical to insufficient authorization.

## 12. Authorization

The authorization engine evaluates a request against configured access rules using authenticated or anonymous principal, action, resource and relevant context.

### 12.1 Supported models

- **RBAC (M1):** users/principals, roles and role-to-permission assignments.
- **ACL (M2):** permissions attached to resources for selected principals.
- **ABAC (M2):** constrained attribute predicates over subject, action, resource and context. No arbitrary executable policy code.
- **OAuth scopes (M3):** evaluate required scopes alongside resource permissions; a valid token alone is insufficient.
- **DAC, MAC and ReBAC:** explanation/comparison initially, not claimed executable models.

### 12.2 Decision behavior

- Explicit public vs protected endpoints; default deny on protected resources without an applicable allow rule.
- Define deny-overrides policy where multiple modeled rules apply and expose rule evaluation order.
- Show the principal, requested action, resource, matching rules and final decision.
- Valid credentials plus insufficient permission normally produce 403 in the example app. Application-specific concealment using 404 may be an explicit advanced option.
- A failed authentication/authorization event is an application decision, not a network packet.

## 13. Observability and inspection tools

### 13.1 Wireshark-inspired capture view

Columns: event/frame number, virtual timestamp, source, destination, protocol, length (only when meaningfully modeled), capture interface/link, direction, summary and outcome.

- Select a capture point (one link/interface, multiple selected points, or global trace).
- Filter by protocol, source/destination IP, device, ports, connection ID, event kind and free-text summary.
- Display wire frames separately from internal events; a combined timeline is optional.
- Clicking an event highlights the relevant link/device and opens the inspector.
- Pause capture display without changing engine state if explicitly supported; otherwise label the action as simulation pause.
- Export JSON with schema version, seed, project configuration reference/snapshot, simulated timestamps and event metadata. Never label JSON as a PCAP.

### 13.2 Protocol inspector

Expandable sections based on the selected modeled frame: Ethernet, ARP, IPv4, ICMP, UDP/TCP, DNS, TLS or HTTP. Only show layers present in that event. Each field includes value, meaning, producer and relevance.

Separate tabs for:

- **Wire view:** information available at the selected capture point.
- **Endpoint view:** internal/decrypted application data known at that endpoint.
- **Explanation:** why the event occurred, upstream causal event, changed state and next expected behavior.

### 13.3 Runtime state panels

Expose relevant runtime state per selected device: interface state, switch MAC table, ARP cache, routes, DNS cache, listening sockets, TCP connections, TLS sessions, NAT mappings, firewall rule counters, session store, token validation and access decisions (only those applicable to the device and milestone).

### 13.4 Sequence diagram and timing

Generate a sequence diagram from actual trace events, with lifelines for participating devices/endpoints. Group TCP/TLS/HTTP exchanges and correlate proxy upstream/downstream connections.

Timing shows simulated DNS, connection, TLS, request processing, time to first byte and total. Missing or skipped phases are marked as such, not assigned fabricated durations. Link delay, processing delay and timeout configuration determine values. Show overlapping phases separately rather than assume all phases are additive.

### 13.5 Browser DevTools and full-stack trace

- Browser Network tab: document/resource rows with method, URL, initiator, type, status/error, content size (modeled), connection ID, cache result and waterfall. Select a row to inspect headers, response body, timing and related capture/trace events. Indicate encrypted wire data separately from endpoint plaintext.
- Derive timing from the virtual clock and actual events, including queued time where modeled, DNS, TCP, TLS, request transmission, waiting/TTFB and download. A reused connection or cache hit skips phases; resource overlap is drawn only when the engine schedules it. Never fabricate measured latency or packet sizes.
- Browser state tab: history, current document, resource dependencies, cookie jar and cache where implemented, TLS security summary and rendering events. Expose a conceptual document tree and clearly label simplified rendering.
- Application trace tab: request handler, authentication, authorization, dependency spans, response and errors, with parent/child IDs. Separate simulated application processing from actual modeled network frames. Cross-highlight relevant nodes, requests, capture events and spans.
- M1 requires a basic Network waterfall, page preview, resource list, navigation timeline and links to packet details; M2 adds richer application/dependency traces, rendering panel, cache and session inspectors. No real host DevTools integration is required.

## 14. Failure injection and troubleshooting

Failures are preferably expressed through editable configuration or explicit link/runtime fault controls, not by inserting a fabricated error event after a successful path. A shortcut UI may apply a reversible configuration patch.

| Scenario | Configuration or fault | Expected evidence |
|---|---|---|
| Link down | Disable a connected link | Failed transmission / unreachable path |
| Wrong subnet or gateway | Misconfigure interface or route | Route/ARP failure or unreachable error |
| Routing loop | Configure cyclic IP forwarding | TTL expiry and optional ICMP time exceeded |
| DNS NXDOMAIN | Remove/alter authoritative record | Negative DNS response; no new hostname connection |
| DNS timeout | Disable/drop resolver traffic | Query retries/timeout according to model |
| TCP refusal | Reachable address with closed listener | RST/refused connection |
| TCP timeout | Firewall drop or link loss | Retries and connection timeout |
| Wrong listener binding | Bind server to another address or loopback | Failure for the targeted nonmatching address |
| Packet loss | Seeded link loss (M2) | Missing segment, retry/retransmission and state updates |
| Invalid certificate | Untrusted CA, expired cert or SAN mismatch | TLS validation failure; no ordinary HTTP request |
| No shared TLS parameters | Incompatible configured profiles (M2) | Handshake failure |
| Invalid credentials | Incorrect demo password/key/token | AuthN failure; appropriate 401/challenge |
| Insufficient permissions | Remove role/resource permission | AuthN succeeds, AuthZ denies; 403 |
| Missing session | Expire/delete demo session (M2) | Authentication required again |
| Upstream failure | Stop proxy backend listener (M2) | Upstream connection failure and configured gateway error |
| Upstream timeout | Backend delay exceeds proxy timeout (M2) | Separate upstream timeout; typical 504 |
| NAT/firewall mistake | Incorrect translation/rule (M2) | Rule/translation evidence and corresponding path failure |

Challenge mode (M3) hides the fault answer, presents the topology and asks learners to identify root cause from evidence. Reveal hints separately from the answer.

## 15. Built-in editable labs

These are example projects, not special engine code paths.

1. **Direct HTTP:** Client ↔ Server on the same subnet; demonstrate ARP, TCP and readable HTTP.
2. **Switched LAN:** Two clients, switch and server; inspect MAC learning and independent TCP connections.
3. **Routed HTTPS:** Client → Switch → Router → Server, plus DNS connected on a reachable network; observe next-hop MAC, routes, TCP, TLS and response.
4. **DNS caching:** Repeat a request, advance simulated time beyond TTL, compare lookups.
5. **TLS trust:** Change trusted CA, certificate SAN or validity and inspect failure point.
6. **Authentication vs authorization:** Same endpoint with no credential, valid low-privilege credential and valid permitted credential; compare 401/403/200.
7. **Firewall/NAT (M2):** Private LAN, gateway and remote server; inspect translations and stateful filtering.
8. **Reverse proxy (M2):** Client → Proxy → Backend; compare TLS termination and re-encryption, backend errors and connection IDs.
9. **Session/JWT (M2):** Login and repeated authenticated requests; compare lookup and token validation, expiry/logout behavior.
10. **OAuth/OIDC (M3):** Browser, client application, identity provider and API; inspect redirects, token endpoint exchanges and resource access.

11. **From URL to rendered page (M1):** build or edit a routed website with DNS, HTTPS, HTML/CSS/image resources, a link/form and declarative JSON fetch; inspect the browser and packet waterfalls.
12. **Partial page load (M1):** misconfigure a resource route, hostname or certificate; compare successful main document with failed resource and its diagnostic.
13. **Browser cache and login (M2):** navigate twice, inspect freshness/304, login/logout, compare two clients' independent session state.
14. **Full-stack store (M2):** web/API server with separately configured database and cache, inspect cache hit/miss and dependency outage; connect the returned data to the page preview.

For every lab include learning objective, editable starter topology, suggested actions, expected observations, failure variation and active-recall questions. Learners can also skip the starter and construct the lab themselves.

## 16. Technical architecture and proposed stack

The following stack is a recommended implementation choice, not a user-mandated constraint.

| Area | Proposed technology |
|---|---|
| Language | TypeScript with strict compiler settings |
| UI | React |
| Build | Vite |
| Topology | React Flow (@xyflow/react) with custom nodes and interface handles |
| Styling | Tailwind CSS and accessible component primitives (e.g. shadcn/ui) |
| Editor / UI state | Zustand or equivalent |
| Simulation | Framework-independent TypeScript, priority queue, optional Web Worker |
| Persistence | IndexedDB, local project JSON import/export |
| Validation | Zod or equivalent schema validator |
| Unit/integration tests | Vitest |
| Browser tests | Playwright |
| Deployment | Static web hosting; no backend required |

Pin compatible dependency versions at implementation time and use an npm lockfile. Do not couple simulation correctness to React render cycles. Avoid a backend, database, WebSocket server or Rust/WASM unless a measured requirement justifies it.

### 16.1 Suggested repository structure

```text
request-lab/
├── spec.md
├── README.md
├── package.json
├── src/
│   ├── app/                  # workspace shell and routing
│   ├── features/
│   │   ├── topology/         # canvas, palette, editing
│   │   ├── configuration/    # device/link forms
│   │   ├── simulation/       # engine integration and controls
│   │   ├── capture/          # frame/event list and filters
│   │   ├── inspector/        # protocol and state inspectors
│   │   ├── browser/          # virtual browser, safe preview, DevTools
│   │   ├── application-trace/ # backend spans and dependency inspection
│   │   ├── request-builder/
│   │   └── lessons/
│   ├── engine/
│   │   ├── core/             # virtual clock, scheduler, event queue
│   │   ├── devices/          # client, switch, router, server, ...
│   │   ├── protocols/        # ethernet, arp, ip, icmp, dns, tcp, udp, tls, http
│   │   ├── browser/          # URL, navigation, resources, browser state
│   │   ├── application/      # declarative routes, data and dependencies
│   │   ├── security/         # credentials, trust, permissions
│   │   ├── trace/            # events, state snapshots, correlation
│   │   └── worker/
│   ├── models/               # schemas and shared types
│   ├── persistence/          # versioned local project storage
│   ├── presets/              # ordinary topology project documents
│   └── components/           # shared accessible UI
├── tests/
│   ├── unit/
│   ├── integration/
│   └── e2e/
└── public/
```

## 17. Non-functional requirements

- **Usability:** obvious initial empty-state instructions; common configuration fields visible first; advanced fields collapsible. Dark/light themes, color plus text/icon status indicators, keyboard controls and reduced-motion support.
- **Performance targets:** smooth topology editing for the M1 project limits; step interaction target under 100 ms on a typical development laptop for small labs; virtualize long trace lists; bound event storage. Benchmark before claiming compliance.
- **Reliability:** malformed configurations do not crash the app. Validation errors identify the device and field. Failed runs preserve the trace. Local storage failure has a visible warning and manual export fallback.
- **Security/privacy:** no arbitrary code execution, no real credential collection, no outbound requests from simulated clients (including assets, links, CSS URLs or redirects), no arbitrary HTML/JS/SQL evaluation, no telemetry unless separately consented. Escape all user text in rendered views, validate project imports, enforce file/event/resource size limits and avoid unsafe HTML rendering.
- **Reproducibility:** versioned schemas, stable IDs, deterministic scheduler and seeded fault injection; test that same inputs produce equivalent traces.
- **Maintainability:** pure protocol handlers where practical, exhaustive TypeScript unions, small modules, explicit protocol simplifications, no hardcoded preset-name branching.
- **Portability:** modern desktop Chromium and Firefox targets. Provide local development and production build instructions in README. Offline use after assets are installed/available; do not claim first-time dependency installation works offline.
- **Educational accuracy:** every supported protocol feature has a documented modeling boundary and representative tests. Unimplemented controls are hidden or marked unavailable.

## 18. Delivery milestones

### M1 — Core interactive lab (first usable release; highest priority)

- Blank canvas, device palette, connection handles, interface configuration, project save/import/export and editable presets.
- Client, switch, router, DNS and application server.
- Ethernet/ARP, connected/static IPv4 routing, basic ICMP, UDP DNS, TCP connection establishment/closure, HTTP/1.1 and simplified TLS 1.3.
- Basic/API key/bearer authentication and RBAC, configurable endpoints and status responses.
- Play/pause/step/reset, actual link animation, capture point selection, decoded modeled fields, internal event inspector and causal explanations.
- DNS, routing, closed port, TLS certificate, invalid credential and permission failure scenarios.
- Sequential client actions, reusable runtime state and basic DNS/ARP caching.
- Mandatory per-client virtual browser: address bar, navigation/history/refresh, safe page preview, configurable web/API resources, link/form and declarative data fetch, basic redirects, resource waterfall and navigation errors.
- At minimum direct HTTP, switched LAN, routed HTTPS, authentication/authorization and URL-to-rendered-page presets.

**M1 scope reduction rule:** If time is limited, reduce optional protocol features, not the blank-canvas topology builder or virtual browser with basic website loading. A polished static preset viewer is not an acceptable replacement for user-built networks.

### M2 — Realistic infrastructure and web application behavior

- Firewall/NAT gateway, reverse proxy, configurable delays/loss, TCP data retransmission, concurrent flows.
- HTTP connection reuse improvements, sessions, modeled JWT claims, cache/redirect behavior, ACL and ABAC.
- TLS termination/re-encryption, richer certificate and compatibility failures.
- Runtime connection tables, enhanced timing/sequence diagrams, infrastructure failure labs.
- Configurable database/cache nodes, named synthetic data operations, dependency calls via topology and correlated application traces.
- Browser session login/logout, cache/ETag/304, concurrent resource loads, conceptual DOM/CSSOM/layout/paint and richer DevTools.

### M3 — Advanced identity and protocol teaching

- Identity provider and CA management tools, mTLS, OAuth 2.0 Authorization Code + PKCE, Client Credentials, OIDC.
- More complete DNS behavior (TCP fallback, independent resolver and authoritative nodes, recursive delegation), TLS passthrough and challenge mode.
- Richer modeled browser policies: same-origin/CORS, mixed content, HSTS and cookie SameSite; browser-driven OIDC interactions.
- Optional HTTP/2, HTTP/3 and TLS 1.2 educational comparisons; executable protocol engines only when separately specified and tested.

No Docker or Kubernetes work is planned in these milestones.

## 19. Acceptance tests and definition of done

### 19.1 User-facing end-to-end tests

| ID | Test | Expected result |
|---|---|---|
| E01 | Start blank; place two clients/server and a switch; connect interfaces, set IPs and listener | Custom topology runs without using a preset |
| E02 | Remove a link from E01 | Request fails at the relevant network stage, not with a canned trace |
| E03 | Add a router between two configured subnets and set routes | Traffic traverses chosen router; MACs change per routed link; TTL decreases |
| E04 | Change route to invalid next hop | Trace changes causally; no successful HTTP exchange |
| E05 | Add DNS server and map hostname to a different reachable server | DNS result changes selected network destination |
| E06 | Repeat DNS lookup before/after TTL | Cache hit before expiry, new query after expiry |
| E07 | Two clients use the same destination port | Distinct connection identities and correct responses |
| E08 | Request a reachable closed port | TCP refusal/RST rather than HTTP status |
| E09 | Compare HTTP and HTTPS on valid listeners | Plaintext HTTP in wire view; HTTPS wire view hides application plaintext |
| E10 | Remove client trust for issuing CA | TLS fails and HTTP request is not sent |
| E11 | Restore CA trust but set wrong hostname | Hostname verification still fails |
| E12 | Send missing/invalid credential, valid unauthorized credential, valid authorized credential | Appropriate 401, 403, successful result, with separate AuthN/AuthZ evidence |
| E13 | Step, pause, replay and reset | Event order is stable; runtime reset preserves topology |
| E14 | Export/import project and repeat same actions with seed | Equivalent configuration and deterministic trace |
| E15 | Select a capture point off the traffic path | No unrelated wire traffic is shown |
| E16 | Create an unsupported switched loop or malformed project | Clear diagnostic; no crash or runaway simulation |
| E17 (M2) | Configure proxy with TLS termination | Distinct downstream/upstream connections; upstream plaintext visible at its capture point |
| E18 (M2) | Drop TCP handshake packets with firewall | Retries and timeout, not immediate HTTP error |
| E19 (M2) | Configure SNAT/DNAT | Original/translated tuples and correct reverse translation |
| E20 (M2) | Drop data segment deterministically | Retransmission and ordered delivery evidence |
| E21 (M3) | Use mismatched PKCE verifier | Token exchange rejected; protected API not reached successfully |
| E22 | From blank topology configure client, DNS, website listener and page resources; enter HTTPS URL in virtual browser | DNS/TCP/TLS/HTTP events use actual topology; page preview reflects returned document and data |
| E23 | Navigate with path, query, explicit port and fragment | Correct listener, request target and Host; fragment never appears on wire |
| E24 | Edit a CSS/image/API resource or its route | Resource request and preview change; missing resource produces partial-load error with matching trace |
| E25 | Click a link, submit a demo form and trigger declarative API fetch | Correct method, body, navigation/data update and correlated wire events |
| E26 | Repeat navigation, refresh and use back/forward; compare two clients | Browser state is isolated; DNS/ARP cache and connection reuse reflect model; history controls work |
| E27 | Configure redirect loop or cross-origin redirect | Bounded redirect failure; no default credential forwarding across origins |
| E28 | Break DNS, TCP listener or TLS trust then navigate | Appropriate browser error, no fabricated rendered success or later HTTP exchange |
| E29 | Inspect resource waterfall and select request | Timings derive from trace; packet and endpoint views correlate; ciphertext remains hidden in wire view |
| E30 | Import malicious page/script/asset URL or oversized resource | No execution or external network access; reject or safely render; enforce limits |
| E31 (M2) | Add API, cache and database devices; fetch products | Cache miss triggers configured database call through topology, subsequent eligible cache hit skips query; page displays returned data |
| E32 (M2) | Disconnect database or expire cache entry | Causal dependency error or renewed query, configured HTTP result and visible page state |
| E33 (M2) | Login, refresh, logout and switch client | Cookie/session scope, expiry and permissions correctly modeled and independently inspectable |
| E34 (M2) | Load cached document/resource then revalidate with ETag | Fresh hit has no wire request; stale validation emits conditional request and 304 reuses stored body |
| E35 (M2) | Inspect resource discovery and conceptual render events | Rendering follows actual document/resource outcomes, no fake network packets for local browser steps |
| E36 (M3) | Configure delegated DNS and OIDC or CORS policy | Trace reflects configured resolver/authority and identity or browser policy decisions, not a preset script |

### 19.2 Test strategy

- Unit: routing prefix match, ARP/MAC cache, DNS TTL, TCP sequence/state transitions, TLS trust decisions, authorization rules, scheduler and import validation.
- Integration: multi-device topology packet forwarding, protocol interactions, connection isolation, faults and causal trace consistency.
- End-to-end: build topology by UI, edit configurations, run and inspect results, save/import and keyboard/presentation controls.
- Negative tests: corrupted project, no route, loops, oversized traces, invalid interface IDs, missing listeners and unimplemented protocol selections.
- Golden traces: representative protocol sequences checked against documented assumptions; avoid hardcoding incidental internal IDs in assertions.

### 19.3 Definition of done for M1

All M1 acceptance cases pass, including E22–E30; a learner can type a URL into a selected virtual client, observe the full modeled network lifecycle, inspect independently loaded resources and interact with the returned page; the application runs locally and as a static build; users can create and modify an arbitrary supported topology from scratch; changes affect protocol behavior; inspection distinguishes observable wire traffic from internal events; supported limitations are visible; README includes startup, tests and a short demonstration guide. A starter scenario alone, mock screen or animation without a working configurable engine does not satisfy this definition.

## 20. Protocol references and implementation guidance

Consult official specifications and documentation during implementation; verify current revisions and errata for version-specific behavior.

- TCP: RFC 9293 — https://www.rfc-editor.org/rfc/rfc9293
- UDP: RFC 768 — https://www.rfc-editor.org/rfc/rfc768
- ARP: RFC 826 — https://www.rfc-editor.org/rfc/rfc826
- IPv4: RFC 791 — https://www.rfc-editor.org/rfc/rfc791
- ICMP: RFC 792 — https://www.rfc-editor.org/rfc/rfc792
- DNS: RFC 1034 / 1035 — https://www.rfc-editor.org/rfc/rfc1034
- HTTP semantics and HTTP/1.1: RFC 9110 / 9112 — https://www.rfc-editor.org/rfc/rfc9110
- HTTP caching: RFC 9111 — https://www.rfc-editor.org/rfc/rfc9111
- TLS 1.3: RFC 8446 and any applicable successor/errata — https://www.rfc-editor.org/info/rfc8446
- X.509 PKI: RFC 5280 — https://www.rfc-editor.org/rfc/rfc5280
- Service identity: RFC 9525 — https://www.rfc-editor.org/rfc/rfc9525
- Basic authentication: RFC 7617 — https://www.rfc-editor.org/rfc/rfc7617
- Bearer token usage: RFC 6750 — https://www.rfc-editor.org/rfc/rfc6750
- JWT: RFC 7519 and RFC 8725 — https://www.rfc-editor.org/rfc/rfc8725
- OAuth 2.0 security BCP: RFC 9700 — https://www.rfc-editor.org/rfc/rfc9700
- PKCE: RFC 7636 — https://www.rfc-editor.org/rfc/rfc7636
- OIDC Core — https://openid.net/specs/openid-connect-core-1_0.html
- React Flow — https://reactflow.dev/learn
- WHATWG URL — https://url.spec.whatwg.org/
- WHATWG HTML — https://html.spec.whatwg.org/
- WHATWG Fetch — https://fetch.spec.whatwg.org/
- MDN HTTP — https://developer.mozilla.org/en-US/docs/Web/HTTP
- W3C Resource Timing — https://www.w3.org/TR/resource-timing/
- OpenTelemetry traces — https://opentelemetry.io/docs/concepts/signals/traces/

## 21. First implementation instruction

Build the topology editor and protocol-independent event engine before adding sophisticated identity flows or polishing presentation visuals. Prove the architecture by constructing a direct HTTP network entirely through the UI, then add a switch, a router and a DNS server and demonstrate that changing the topology or its configuration changes actual simulated forwarding behavior. Extend the same engine with TLS and access control rather than introducing special-case scenario scripts. Then implement the mandatory browser MVP: enter a URL in a user-created client, load a configured website with dependent resources, inspect correlated network events and update the preview from an API response. Treat this as a release gate before visual polish or optional advanced protocol features.

The product is successful when a learner can build an unfamiliar supported network, predict what will happen, run it, observe the evidence and explain any difference between prediction and result.

# Google Cloud and live voice

The default local workflow needs no cloud project. These steps are for an authorized project operator when ready to use credits or billable services. Use a dedicated hackathon project. The app has no client-side Google model credentials.

## Real voice with the local SQLite demo

1. Choose an existing authorized project with the Vertex AI API enabled, model access and a supported location. Verify access to the GA model **gemini-live-2.5-flash-native-audio** in Model Garden. The project needs a quota and the invoking account needs Vertex AI User permissions. Check the model's region table for your project. [Google model reference](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/2-5-flash-live-api)
2. Install the optional server dependencies and obtain Application Default Credentials. Run the following commands from the repository root, substituting your project ID.
   
   ```powershell
   .\.venv\Scripts\python -m pip install -r backend/cloud-requirements.txt
   gcloud auth application-default login
   gcloud auth application-default set-quota-project YOUR_PROJECT_ID
   Copy-Item backend/.env.example backend/.env
   ```

3. Set GOOGLE_CLOUD_PROJECT, GOOGLE_CLOUD_LOCATION and VOICE_ENABLED=1 in backend/.env. Restart the local server and click **Start voice session**. Allow microphone access. Keep credentials out of Git. [Session setup and resumption](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/start-manage-session) · [Audio formats](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/send-audio-video-streams)

## Firestore, Firebase and Cloud Run

1. In the authorized project create a Firestore Native mode default database in the chosen region. Add Firebase to the same project. Enable Email/Password Authentication, register a web app and copy its public web API key. Create two dedicated test users and record their UIDs. Add your HTTPS hostname to Firebase authorized domains. Direct client access to Firestore is unnecessary. For a dedicated database use the deny-client-access rules supplied in infrastructure/firestore.rules. Server access is governed by IAM. [Firebase token verification](https://firebase.google.com/docs/auth/admin/verify-id-tokens) · [Firestore transactions](https://firebase.google.com/docs/firestore/manage-data/transactions)
2. From an operator environment with Firestore write and Firebase Authentication admin privileges, initialize the dedicated fictional organization and assign signed custom claims. The command checks for conflicting existing claims and can be rerun. Re-sign-in after assignment.
   
   ```powershell
   .\.venv\Scripts\python -m infrastructure.bootstrap --project YOUR_PROJECT_ID --org hackathon-ai-medha --clerk-uid CLERK_UID --manager-uid MANAGER_UID --apply
   ```
   
   The runtime service account needs Vertex AI User, Cloud Datastore User and permission to read Firebase Authentication users for revocation checks, such as Firebase Authentication Viewer. Keep account provisioning permissions with the operator. Cloud Run uses an attached service account and ADC. [Firebase custom claims](https://firebase.google.com/docs/auth/admin/custom-claims)
3. Copy infrastructure/cloud.env.example.yaml to a private deployment environment file. Fill in the project, org, web key, region and exact HTTPS origin. Set APP_ENV=cloud, DEV_AUTH=0 and STORAGE=firestore. The server checks configuration at startup. One image serves both the frontend and the WebSocket backend. Build locally with `docker build -t vyapaar-saathi .`.
4. For an authorized deployment, use a pre-created Artifact Registry repository, authenticated Docker client and service account. Choose an assigned custom domain for APP_ORIGINS or obtain the generated Cloud Run hostname after initial deployment and update that environment value before signing in. Use the actual URL, with no trailing slash.

   ```powershell
   $image = "REGION-docker.pkg.dev/YOUR_PROJECT_ID/YOUR_REPOSITORY/vyapaar-saathi:v1"
   docker tag vyapaar-saathi $image
   docker push $image
   gcloud run deploy vyapaar-saathi --project YOUR_PROJECT_ID --region REGION --image $image --service-account RUNTIME_ACCOUNT_EMAIL --env-vars-file infrastructure/cloud.env.yaml --timeout 1800 --concurrency 16 --max-instances 1 --allow-unauthenticated
   ```

   Public ingress serves the sign-in page. Protected REST actions and voice connections verify Firebase identity at the application layer. Use one instance for the prototype’s in-memory resumption and rate controls. Set billing alerts separately and inspect actual usage. Cloud Run treats WebSockets as long-lived requests, subject to its request timeout. [Cloud Run WebSocket deployment](https://cloud.google.com/run/docs/triggering/websockets)

5. Verify /health and /ready. Sign in as the clerk and use a separate browser profile for the manager. Verify one in-policy order, one credit exception, lost-response recovery and cancellation against the cloud database before a presentation.

## Remaining production work

Firestore persistence, Firebase identity, Cloud Run, native microphone audio and billed model behavior need a credentialed smoke test. The browser smoke test uses local identities and SQLite. Desktop and simulated mobile layouts were exercised. Physical device audio, noise tolerance, speech accuracy, p50 latency, cost and ROI require pilot measurements.

Workspace snapshots scan collections for this small seeded catalog. Add pagination, order-specific queries and aggregated metrics before growing the dataset. Rate limiting and voice resumption handles are per-process. For scale, add shared limits, token refresh, durable session coordination and observability. Workspace refresh polls every three seconds. Sign in again after token expiry. The language switch translates navigation and selected order desk controls. Full interface localization and native Hindi read-back verification remain future work. Audio and transcripts are not persisted by the application. Review Google's resumption retention and business data controls with the distributor before using real customer data.


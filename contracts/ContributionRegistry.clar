 
(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-DUPLICATE-CONTENT u101)
(define-constant ERR-INVALID-LANGUAGE-ID u102)
(define-constant ERR-INVALID-DESCRIPTION u103)
(define-constant ERR-INVALID-HASH u104)
(define-constant ERR-CONTRIBUTION-NOT-FOUND u105)
(define-constant ERR-ALREADY-VERIFIED u106)
(define-constant ERR-INVALID-TIMESTAMP u107)
(define-constant ERR-AUTHORITY-NOT-VERIFIED u108)
(define-constant ERR-INVALID-METADATA u109)
(define-constant ERR-MAX-CONTRIBUTIONS u110)

(define-data-var contribution-counter uint u0)
(define-data-var max-contributions uint u10000)
(define-data-var authority-contract (optional principal) none)
(define-data-var verification-threshold uint u3)
(define-data-var submission-fee uint u500)

(define-map contributions
  { contribution-id: uint }
  {
    content-hash: (buff 32),
    language-id: (string-ascii 32),
    description: (string-ascii 256),
    contributor: principal,
    timestamp: uint,
    verified: bool,
    metadata: (string-ascii 512),
    verification-count: uint
  }
)

(define-map content-hashes
  { content-hash: (buff 32) }
  { contribution-id: uint }
)

(define-map verification-votes
  { contribution-id: uint, voter: principal }
  { vote: bool }
)

(define-read-only (get-contribution (id uint))
  (map-get? contributions { contribution-id: id })
)

(define-read-only (get-contribution-by-hash (hash (buff 32)))
  (match (map-get? content-hashes { content-hash: hash })
    entry (map-get? contributions { contribution-id: (get contribution-id entry) })
    none)
)

(define-read-only (get-verification-vote (id uint) (voter principal))
  (map-get? verification-votes { contribution-id: id, voter: voter })
)

(define-read-only (get-contribution-count)
  (ok (var-get contribution-counter))
)

(define-private (validate-language-id (language-id (string-ascii 32)))
  (if (and (> (len language-id) u0) (<= (len language-id) u32))
      (ok true)
      (err ERR-INVALID-LANGUAGE-ID))
)

(define-private (validate-description (description (string-ascii 256)))
  (if (and (> (len description) u0) (<= (len description) u256))
      (ok true)
      (err ERR-INVALID-DESCRIPTION))
)

(define-private (validate-content-hash (hash (buff 32)))
  (if (is-eq (len hash) u32)
      (ok true)
      (err ERR-INVALID-HASH))
)

(define-private (validate-metadata (metadata (string-ascii 512)))
  (if (<= (len metadata) u512)
      (ok true)
      (err ERR-INVALID-METADATA))
)

(define-private (validate-timestamp (ts uint))
  (if (>= ts block-height)
      (ok true)
      (err ERR-INVALID-TIMESTAMP))
)

(define-private (validate-principal (p principal))
  (if (not (is-eq p 'SP000000000000000000002Q6VF78))
      (ok true)
      (err ERR-NOT-AUTHORIZED))
)

(define-public (set-authority-contract (contract-principal principal))
  (begin
    (try! (validate-principal contract-principal))
    (asserts! (is-none (var-get authority-contract)) (err ERR-AUTHORITY-NOT-VERIFIED))
    (var-set authority-contract (some contract-principal))
    (ok true)
  )
)

(define-public (set-verification-threshold (threshold uint))
  (begin
    (asserts! (> threshold u0) (err ERR-INVALID-VOTING-THRESHOLD))
    (asserts! (is-some (var-get authority-contract)) (err ERR-AUTHORITY-NOT-VERIFIED))
    (var-set verification-threshold threshold)
    (ok true)
  )
)

(define-public (set-submission-fee (fee uint))
  (begin
    (asserts! (>= fee u0) (err ERR-INVALID-METADATA))
    (asserts! (is-some (var-get authority-contract)) (err ERR-AUTHORITY-NOT-VERIFIED))
    (var-set submission-fee fee)
    (ok true)
  )
)

(define-public (submit-contribution (content-hash (buff 32)) (language-id (string-ascii 32)) (description (string-ascii 256)) (metadata (string-ascii 512)))
  (let
    (
      (id (var-get contribution-counter))
      (contributor tx-sender)
      (authority (var-get authority-contract))
    )
    (asserts! (< id (var-get max-contributions)) (err ERR-MAX-CONTRIBUTIONS))
    (try! (validate-content-hash content-hash))
    (try! (validate-language-id language-id))
    (try! (validate-description description))
    (try! (validate-metadata metadata))
    (asserts! (is-none (map-get? content-hashes { content-hash: content-hash })) (err ERR-DUPLICATE-CONTENT))
    (asserts! (is-some authority) (err ERR-AUTHORITY-NOT-VERIFIED))
    (try! (stx-transfer? (var-get submission-fee) tx-sender (unwrap! authority (err ERR-AUTHORITY-NOT-VERIFIED))))
    (map-set contributions
      { contribution-id: id }
      {
        content-hash: content-hash,
        language-id: language-id,
        description: description,
        contributor: contributor,
        timestamp: block-height,
        verified: false,
        metadata: metadata,
        verification-count: u0
      }
    )
    (map-set content-hashes { content-hash: content-hash } { contribution-id: id })
    (var-set contribution-counter (+ id u1))
    (print { event: "contribution-submitted", id: id, contributor: contributor })
    (ok id)
  )
)

(define-public (vote-on-contribution (id uint) (vote bool))
  (let
    (
      (contribution (map-get? contributions { contribution-id: id }))
      (voter tx-sender)
    )
    (match contribution
      entry
      (begin
        (asserts! (not (get verified entry)) (err ERR-ALREADY-VERIFIED))
        (asserts! (is-none (map-get? verification-votes { contribution-id: id, voter: voter })) (err ERR-NOT-AUTHORIZED))
        (map-set verification-votes { contribution-id: id, voter: voter } { vote: vote })
        (let
          (
            (new-count (if vote (+ (get verification-count entry) u1) (get verification-count entry)))
          )
          (map-set contributions
            { contribution-id: id }
            {
              content-hash: (get content-hash entry),
              language-id: (get language-id entry),
              description: (get description entry),
              contributor: (get contributor entry),
              timestamp: (get timestamp entry),
              verified: (>= new-count (var-get verification-threshold)),
              metadata: (get metadata entry),
              verification-count: new-count
            }
          )
          (print { event: "vote-cast", id: id, voter: voter, vote: vote })
          (ok true)
        )
      )
      (err ERR-CONTRIBUTION-NOT-FOUND)
    )
  )
)